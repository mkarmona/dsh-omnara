import { defineTool } from '@deepseek-ai/dsh-tools';
import { FILE_DIGEST_HEADER, sdk as omnaraSdk } from '@omnara/sdk';
import { CONFIG_FALLBACKS, readLiveNumber } from '../config.js';
import { redactSecrets } from '../redact.js';
import { EVENT_KINDS, artifactReferencesOfEvent, jsonByteLength } from '../event-projection.js';
import { presentersFor } from '../presentation.js';
import { METADATA_TEXT_MAX_BYTES, asNonNegativeInteger, asString, boundString, isRecord, readBlobPreview, } from './binary-preview.js';
import { READ_TIMEOUT_MS, OmnaraInvalidArgumentError, assertNotAborted, explicitId, normalizeToolError, redactDeep, renderTextBlock, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
const ARTIFACT_ACTIONS = ['get', 'read', 'list_from_timeline'];
const MAX_EVENTS_HARD_MAX = 500;
function invalid(message) {
    return new OmnaraInvalidArgumentError(message);
}
function parseAction(args) {
    if (args.action === 'get' ||
        args.action === 'read' ||
        args.action === 'list_from_timeline') {
        return args.action;
    }
    throw invalid('action must be "get", "read", or "list_from_timeline".');
}
function requireId(value, label) {
    if (value === undefined)
        throw invalid(`${label} is required.`);
    const id = explicitId(value, label);
    if (id === undefined)
        throw invalid(`${label} is required.`);
    return id;
}
function parseSequence(value, label) {
    if (value === undefined)
        return undefined;
    const parsed = asNonNegativeInteger(value);
    if (parsed === undefined) {
        throw invalid(`${label} must be a non-negative integer sequence.`);
    }
    return parsed;
}
function parseScanLimit(value, maxEventsPerRead) {
    const max = Math.max(1, Math.min(maxEventsPerRead, MAX_EVENTS_HARD_MAX));
    if (value === undefined)
        return max;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
        throw invalid(`limit must be an integer from 1 to ${max}.`);
    }
    return value;
}
function mapArtifactMetadata(raw) {
    const source = isRecord(raw) ? raw : {};
    const contentType = asString(source.content_type);
    const filename = asString(source.filename);
    const digest = asString(source.digest);
    const sizeBytes = asNonNegativeInteger(source.size_bytes);
    return {
        artifactId: boundString(asString(source.id) ?? '', METADATA_TEXT_MAX_BYTES),
        orgId: boundString(asString(source.org_id) ?? '', METADATA_TEXT_MAX_BYTES),
        projectId: boundString(asString(source.project_id) ?? '', METADATA_TEXT_MAX_BYTES),
        agentId: boundString(asString(source.agent_id) ?? '', METADATA_TEXT_MAX_BYTES),
        ...(contentType !== undefined
            ? { contentType: boundString(contentType, METADATA_TEXT_MAX_BYTES) }
            : {}),
        ...(filename !== undefined
            ? { filename: boundString(filename, METADATA_TEXT_MAX_BYTES) }
            : {}),
        ...(digest !== undefined
            ? { digest: boundString(digest, METADATA_TEXT_MAX_BYTES) }
            : {}),
        ...(sizeBytes !== undefined ? { sizeBytes } : {}),
        createdAt: boundString(asString(source.created_at) ?? '', METADATA_TEXT_MAX_BYTES),
    };
}
function capTimelineResult(result, maxBytes, cursors) {
    if (jsonByteLength(result) <= maxBytes)
        return result;
    const backward = cursors.requestBeforeSequence !== undefined;
    let kept = [...result.artifacts];
    const build = (items) => {
        if (items.length === 0) {
            return {
                ...result,
                artifacts: [],
                nextAfterSequence: backward
                    ? result.nextAfterSequence
                    : (cursors.requestAfterSequence ?? 0),
                nextBeforeSequence: backward
                    ? (cursors.requestBeforeSequence ?? result.nextBeforeSequence)
                    : result.nextBeforeSequence,
                hasMore: false,
                truncated: true,
            };
        }
        const firstSequence = items[0]?.sequence;
        const lastSequence = items.at(-1)?.sequence;
        return {
            ...result,
            artifacts: items,
            nextAfterSequence: lastSequence ?? result.nextAfterSequence,
            nextBeforeSequence: backward
                ? (firstSequence ?? result.nextBeforeSequence)
                : result.nextBeforeSequence,
            hasMore: true,
            truncated: true,
        };
    };
    while (kept.length > 0 && jsonByteLength(build(kept)) > maxBytes) {
        const lastSequence = kept[kept.length - 1]?.sequence;
        if (lastSequence === undefined)
            break;
        kept = kept.filter((item) => item.sequence !== lastSequence);
    }
    return build(kept);
}
function renderGet(value, maxChars) {
    const lines = [
        `Omnara artifact ${value.artifactId} — digest: ${value.digest ?? 'unavailable'} (${value.contentType ?? 'unknown type'})`,
        `- agent: ${value.agentId}, project: ${value.projectId}`,
        `- filename: ${value.filename ?? 'none'}`,
        `- size: ${value.sizeBytes !== undefined ? `${value.sizeBytes} bytes` : 'unknown'}`,
        `- created: ${value.createdAt}`,
    ];
    return renderTextBlock(lines.join('\n'), maxChars);
}
function renderRead(value, maxChars) {
    const lines = [
        `Omnara artifact ${value.artifactId} — digest: ${value.digest ?? 'unavailable'} (${value.contentType ?? 'unknown type'})`,
        `- agent: ${value.agentId}, project: ${value.projectId}`,
        `- filename: ${value.filename ?? 'none'}`,
        `- size: ${value.sizeBytes !== undefined ? `${value.sizeBytes} bytes` : 'unknown'}`,
    ];
    if (value.binary) {
        lines.push('Binary content: preview omitted; metadata and digest only.');
    }
    else if (value.previewFallback === 'extension_utf8') {
        lines.push(value.truncated
            ? 'Text preview (extension fallback, truncated):'
            : 'Text preview (extension fallback):');
        lines.push(value.text !== undefined && value.text.length > 0 ? value.text : '(empty)');
    }
    else {
        lines.push(value.truncated ? 'Text preview (truncated):' : 'Text preview:');
        lines.push(value.text !== undefined && value.text.length > 0 ? value.text : '(empty)');
    }
    if (value.truncated) {
        lines.push('Output truncated; use the byte limit or metadata-only view for large artifacts.');
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
function renderTimeline(value, maxChars) {
    const lines = [
        `Timeline-derived artifact references for agent ${value.agentId} in project ${value.projectId} (${value.artifacts.length} reference(s) from ${value.scannedEvents} scanned event(s); not a complete artifact listing):`,
    ];
    if (value.artifacts.length === 0)
        lines.push('No timeline artifact references found.');
    for (const ref of value.artifacts) {
        lines.push(`- ${ref.artifactId} at event #${ref.sequence} block ${ref.blockIndex} (${ref.eventKind}, ${ref.eventId})`);
    }
    if (value.truncated) {
        lines.push('Output truncated by maxResponseBytes; rescan with afterSequence or a smaller limit.');
    }
    if (value.nextBeforeSequence !== null) {
        lines.push(`Older events: call omnara_artifact with action "list_from_timeline" and beforeSequence ${value.nextBeforeSequence}.`);
    }
    if (value.hasMore) {
        lines.push(`More events: call omnara_artifact with action "list_from_timeline" and afterSequence ${value.nextAfterSequence}.`);
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
function metadataProperties() {
    return {
        artifactId: { type: 'string', required: true },
        orgId: { type: 'string', required: true },
        projectId: { type: 'string', required: true },
        agentId: { type: 'string', required: true },
        contentType: { type: 'string' },
        filename: { type: 'string' },
        digest: { type: 'string' },
        sizeBytes: { type: 'integer' },
        createdAt: { type: 'string', required: true },
    };
}
function nullableIntegerSchema() {
    return { oneOf: [{ type: 'integer' }, { type: 'null' }] };
}
/** Register the Batch 4 core artifact tool and return its disposer. */
export function registerArtifactTools(ctx, config, service) {
    const limitMax = Math.max(1, Math.min(readLiveNumber(config.maxEventsPerRead, CONFIG_FALLBACKS.maxEventsPerRead), MAX_EVENTS_HARD_MAX));
    const artifactTool = defineTool({
        name: 'omnara_artifact',
        description: "Reads artifact metadata/digest, a bounded UTF-8 preview, or timeline-derived references from one bounded agent timeline scan. Nothing is written to local files.",
        parameters: {
            action: {
                type: 'string',
                required: true,
                enum: [...ARTIFACT_ACTIONS],
                description: "get metadata+digest; read bounded text (binary/unknown types return metadata only); list_from_timeline scans one bounded timeline page (never a global listing; no global artifact list exists).",
            },
            orgId: {
                type: 'string',
                description: "Org ID (org_...). Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.",
            },
            projectId: {
                type: 'string',
                description: "Project ID (proj_...). Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.",
            },
            agentId: {
                type: 'string',
                required: true,
                description: "Agent ID (agt_...) owning the artifact or scanned timeline.",
            },
            artifactId: {
                type: 'string',
                description: "Artifact ID (art_...); needed for get/read, omit for list_from_timeline.",
            },
            afterSequence: {
                type: 'integer',
                description: "Exclusive sequence cursor: scan events after this sequence; list_from_timeline only, not with beforeSequence.",
            },
            beforeSequence: {
                type: 'integer',
                description: "Exclusive sequence boundary: scan older events before this sequence; list_from_timeline only, not with afterSequence.",
            },
            limit: {
                type: 'integer',
                description: `1-${limitMax} events, default ${limitMax}; list_from_timeline only.`,
            },
        },
        timeoutMs: READ_TIMEOUT_MS,
        isConcurrencySafe: () => true,
        ...presentersFor('omnara_artifact', config.maxRenderTextChars),
        output: {
            schema: {
                oneOf: [
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'get', required: true },
                            ...metadataProperties(),
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'read', required: true },
                            ...metadataProperties(),
                            binary: { type: 'boolean', required: true },
                            text: { type: 'string' },
                            previewFallback: { type: 'string', enum: ['extension_utf8'] },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'list_from_timeline', required: true },
                            timelineDerived: { type: 'boolean', const: true, required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            agentId: { type: 'string', required: true },
                            artifacts: {
                                type: 'array',
                                required: true,
                                items: {
                                    type: 'object',
                                    additionalProperties: false,
                                    properties: {
                                        artifactId: { type: 'string', required: true },
                                        sequence: { type: 'integer', required: true },
                                        eventId: { type: 'string', required: true },
                                        eventKind: { type: 'string', enum: [...EVENT_KINDS], required: true },
                                        blockIndex: { type: 'integer', required: true },
                                        createdAt: { type: 'string', required: true },
                                        excludeFromModelContext: { type: 'boolean' },
                                    },
                                },
                            },
                            scannedEvents: { type: 'integer', required: true },
                            nextAfterSequence: { type: 'integer', required: true },
                            nextBeforeSequence: { ...nullableIntegerSchema(), required: true },
                            hasMore: { type: 'boolean', required: true },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                ],
            },
            render(_args, value) {
                const result = value;
                if (result.action === 'get')
                    return renderGet(result, config.maxRenderTextChars);
                if (result.action === 'read')
                    return renderRead(result, config.maxRenderTextChars);
                return renderTimeline(result, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                const action = parseAction(args);
                validateScopeArgs({ orgId: args.orgId, projectId: args.projectId });
                const agentId = explicitId(args.agentId, 'agentId');
                const artifactId = explicitId(args.artifactId, 'artifactId');
                const signalOption = exec.signal !== undefined ? { signal: exec.signal } : {};
                if (action === 'get' || action === 'read') {
                    if (args.afterSequence !== undefined ||
                        args.beforeSequence !== undefined ||
                        args.limit !== undefined) {
                        throw invalid('afterSequence, beforeSequence, and limit are only supported for list_from_timeline.');
                    }
                    const requiredAgentId = requireId(agentId, 'agentId');
                    const requiredArtifactId = requireId(artifactId, 'artifactId');
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const path = {
                        orgID: orgId,
                        projectID: projectId,
                        agentID: requiredAgentId,
                        artifactID: requiredArtifactId,
                    };
                    const metadataResponse = await omnaraSdk.getArtifact({
                        client,
                        path,
                        ...signalOption,
                    });
                    const metadata = mapArtifactMetadata(metadataResponse.data);
                    if (action === 'get') {
                        const result = {
                            action: 'get',
                            ...metadata,
                        };
                        return redactDeep(result);
                    }
                    const contentResponse = (await omnaraSdk.getArtifactContent({
                        client,
                        path,
                        parseAs: 'blob',
                        ...signalOption,
                    }));
                    const headerType = contentResponse.response?.headers.get('content-type') ?? undefined;
                    const headerDigest = contentResponse.response?.headers.get(FILE_DIGEST_HEADER) ?? undefined;
                    return await readBlobPreview({
                        data: contentResponse.data,
                        ...(headerType !== undefined ? { headerType } : {}),
                        ...(headerDigest !== undefined ? { headerDigest } : {}),
                        maxEventTextBytes: config.maxEventTextBytes,
                        maxResponseBytes: config.maxResponseBytes,
                        base: {
                            action: 'read',
                            artifactId: metadata.artifactId,
                            orgId: metadata.orgId,
                            projectId: metadata.projectId,
                            agentId: metadata.agentId,
                            ...(metadata.filename !== undefined ? { filename: metadata.filename } : {}),
                            createdAt: metadata.createdAt,
                        },
                        ...(metadata.contentType !== undefined
                            ? { preferredContentType: metadata.contentType }
                            : {}),
                        ...(metadata.digest !== undefined ? { preferredDigest: metadata.digest } : {}),
                        ...(metadata.sizeBytes !== undefined
                            ? { preferredSizeBytes: metadata.sizeBytes }
                            : {}),
                        ...(metadata.filename !== undefined ? { filenameHint: metadata.filename } : {}),
                        fallbackToDataSize: false,
                        decodeStructured: true,
                    });
                }
                if (artifactId !== undefined)
                    throw invalid('artifactId is only supported for get and read.');
                const requiredAgentId = requireId(agentId, 'agentId');
                const afterSequence = parseSequence(args.afterSequence, 'afterSequence');
                const beforeSequence = parseSequence(args.beforeSequence, 'beforeSequence');
                if (afterSequence !== undefined && beforeSequence !== undefined) {
                    throw invalid('afterSequence and beforeSequence cannot be combined.');
                }
                const limit = parseScanLimit(args.limit, readLiveNumber(config.maxEventsPerRead, CONFIG_FALLBACKS.maxEventsPerRead));
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const response = await omnaraSdk.listEvents({
                    client,
                    path: { orgID: orgId, projectID: projectId, agentID: requiredAgentId },
                    query: {
                        ...(afterSequence !== undefined ? { after_sequence: afterSequence } : {}),
                        ...(beforeSequence !== undefined ? { before_sequence: beforeSequence } : {}),
                        limit,
                    },
                    ...signalOption,
                });
                const rawEvents = response.data.data ?? [];
                const scanned = rawEvents.slice(0, limit);
                const limited = rawEvents.length > scanned.length;
                const references = scanned
                    .flatMap((event) => artifactReferencesOfEvent(event))
                    .sort((a, b) => a.sequence - b.sequence ||
                    a.blockIndex - b.blockIndex ||
                    a.artifactId.localeCompare(b.artifactId) ||
                    a.eventId.localeCompare(b.eventId));
                const nextBefore = response.data.next_before_sequence ?? null;
                const result = {
                    action: 'list_from_timeline',
                    timelineDerived: true,
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    agentId: redactSecrets(requiredAgentId),
                    artifacts: references,
                    scannedEvents: scanned.length,
                    nextAfterSequence: response.data.next_after_sequence ?? afterSequence ?? 0,
                    nextBeforeSequence: nextBefore,
                    hasMore: response.data.has_more === true || limited,
                    truncated: limited,
                };
                return redactDeep(capTimelineResult(result, config.maxResponseBytes, {
                    ...(afterSequence !== undefined ? { requestAfterSequence: afterSequence } : {}),
                    ...(beforeSequence !== undefined ? { requestBeforeSequence: beforeSequence } : {}),
                }));
            }
            catch (error) {
                if (error instanceof Error && error.name === 'AbortError')
                    throw error;
                throw normalizeToolError(error);
            }
        },
    });
    return ctx.tools.register(artifactTool);
}
//# sourceMappingURL=artifacts.js.map