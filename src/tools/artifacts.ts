import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { FILE_DIGEST_HEADER, sdk as omnaraSdk } from '@omnara/sdk';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { redactSecrets } from '../redact.js';
import {
  EVENT_KINDS,
  artifactReferencesOfEvent,
  jsonByteLength,
  truncateToBytes,
  utf8ByteLength,
} from '../event-projection.js';
import type { ArtifactReference } from '../event-projection.js';
import { presentersFor } from '../presentation.js';
import {
  READ_TIMEOUT_MS,
  OmnaraInvalidArgumentError,
  assertNotAborted,
  explicitId,
  normalizeToolError,
  redactDeep,
  renderTextBlock,
  resolveScope,
  validateScopeArgs,
} from '../tool-helpers.js';
import type { RenderBlock } from '../tool-helpers.js';

const ARTIFACT_ACTIONS = ['get', 'read', 'list_from_timeline'] as const;
const MAX_EVENTS_HARD_MAX = 200;
const METADATA_TEXT_MAX_BYTES = 1_024;

type ArtifactAction = (typeof ARTIFACT_ACTIONS)[number];

interface ArtifactMetadataResult {
  action: 'get';
  artifactId: string;
  orgId: string;
  projectId: string;
  agentId: string;
  contentType?: string;
  filename?: string;
  digest?: string;
  sizeBytes?: number;
  createdAt: string;
}

interface ArtifactReadResult {
  action: 'read';
  artifactId: string;
  orgId: string;
  projectId: string;
  agentId: string;
  binary: boolean;
  contentType?: string;
  filename?: string;
  digest?: string;
  sizeBytes?: number;
  createdAt: string;
  text?: string;
  truncated: boolean;
}

interface ArtifactTimelineResult {
  action: 'list_from_timeline';
  timelineDerived: true;
  orgId: string;
  projectId: string;
  agentId: string;
  artifacts: ArtifactReference[];
  scannedEvents: number;
  nextAfterSequence: number;
  nextBeforeSequence: number | null;
  hasMore: boolean;
  truncated: boolean;
}

type ArtifactResult = ArtifactMetadataResult | ArtifactReadResult | ArtifactTimelineResult;

function invalid(message: string): OmnaraInvalidArgumentError {
  return new OmnaraInvalidArgumentError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNonNegativeInteger(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return undefined;
  if (!Number.isSafeInteger(value)) return undefined;
  return value;
}

function boundText(value: string, maxBytes: number): string {
  return truncateToBytes(redactSecrets(value), maxBytes).text;
}

function parseAction(args: { action?: unknown }): ArtifactAction {
  if (
    args.action === 'get' ||
    args.action === 'read' ||
    args.action === 'list_from_timeline'
  ) {
    return args.action;
  }
  throw invalid('action must be "get", "read", or "list_from_timeline".');
}

function requireId(value: string | undefined, label: string): string {
  if (value === undefined) throw invalid(`${label} is required.`);
  const id = explicitId(value, label);
  if (id === undefined) throw invalid(`${label} is required.`);
  return id;
}

function parseSequence(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = asNonNegativeInteger(value);
  if (parsed === undefined) {
    throw invalid(`${label} must be a non-negative integer sequence.`);
  }
  return parsed;
}

function parseScanLimit(value: unknown, maxEventsPerRead: number): number {
  const max = Math.max(1, Math.min(maxEventsPerRead, MAX_EVENTS_HARD_MAX));
  if (value === undefined) return max;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw invalid(`limit must be an integer from 1 to ${max}.`);
  }
  return value;
}

function baseContentType(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const [first] = value.split(';');
  const normalized = first?.trim().toLowerCase();
  return normalized !== undefined && normalized.length > 0 ? normalized : undefined;
}

function isTextContentType(value: string | undefined): boolean {
  const base = baseContentType(value);
  if (base === undefined) return false;
  return (
    base.startsWith('text/') ||
    base === 'application/json' ||
    base.endsWith('+json') ||
    base === 'application/xml' ||
    base.endsWith('+xml') ||
    base === 'application/yaml' ||
    base.endsWith('+yaml')
  );
}

function isJsonContentType(value: string | undefined): boolean {
  const base = baseContentType(value);
  if (base === undefined) return false;
  return base === 'application/json' || base.endsWith('+json');
}

function mapArtifactMetadata(raw: unknown): Omit<ArtifactMetadataResult, 'action'> {
  const source = isRecord(raw) ? raw : {};
  const contentType = asString(source.content_type);
  const filename = asString(source.filename);
  const digest = asString(source.digest);
  const sizeBytes = asNonNegativeInteger(source.size_bytes);
  return {
    artifactId: boundText(asString(source.id) ?? '', METADATA_TEXT_MAX_BYTES),
    orgId: boundText(asString(source.org_id) ?? '', METADATA_TEXT_MAX_BYTES),
    projectId: boundText(asString(source.project_id) ?? '', METADATA_TEXT_MAX_BYTES),
    agentId: boundText(asString(source.agent_id) ?? '', METADATA_TEXT_MAX_BYTES),
    ...(contentType !== undefined
      ? { contentType: boundText(contentType, METADATA_TEXT_MAX_BYTES) }
      : {}),
    ...(filename !== undefined
      ? { filename: boundText(filename, METADATA_TEXT_MAX_BYTES) }
      : {}),
    ...(digest !== undefined
      ? { digest: boundText(digest, METADATA_TEXT_MAX_BYTES) }
      : {}),
    ...(sizeBytes !== undefined ? { sizeBytes } : {}),
    createdAt: boundText(asString(source.created_at) ?? '', METADATA_TEXT_MAX_BYTES),
  };
}

type TextConversion = { ok: true; text: string } | { ok: false };

async function convertContentToText(data: unknown, textLike: boolean): Promise<TextConversion> {
  if (!textLike) return { ok: false };
  if (typeof data === 'string') return { ok: true, text: data };
  if (typeof data === 'number' || typeof data === 'boolean') {
    return { ok: true, text: JSON.stringify(data) };
  }
  if (data instanceof Blob) {
    try {
      return { ok: true, text: await data.text() };
    } catch {
      return { ok: false };
    }
  }
  if (data instanceof ArrayBuffer) {
    return { ok: true, text: new TextDecoder().decode(new Uint8Array(data)) };
  }
  if (ArrayBuffer.isView(data)) {
    return {
      ok: true,
      text: new TextDecoder().decode(
        new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength),
      ),
    };
  }
  if (isRecord(data) || Array.isArray(data)) {
    try {
      const text = JSON.stringify(data);
      return typeof text === 'string' ? { ok: true, text } : { ok: false };
    } catch {
      return { ok: false };
    }
  }
  return { ok: false };
}

function capReadResult(result: ArtifactReadResult, maxBytes: number): ArtifactReadResult {
  if (jsonByteLength(result) <= maxBytes) return result;
  if (typeof result.text !== 'string') return result;
  let text = result.text;
  let candidate: ArtifactReadResult = { ...result, text, truncated: true };
  while (jsonByteLength(candidate) > maxBytes && text.length > 0) {
    const overflow = jsonByteLength(candidate) - maxBytes;
    const currentBytes = utf8ByteLength(text);
    const targetBytes = Math.max(0, currentBytes - Math.max(overflow, 1));
    const next = truncateToBytes(text, targetBytes);
    text = next.text.length < text.length ? next.text : text.slice(0, text.length - 1);
    candidate = { ...result, text, truncated: true };
  }
  return candidate;
}

function capTimelineResult(
  result: ArtifactTimelineResult,
  maxBytes: number,
  cursors: { requestAfterSequence?: number; requestBeforeSequence?: number },
): ArtifactTimelineResult {
  if (jsonByteLength(result) <= maxBytes) return result;
  const backward = cursors.requestBeforeSequence !== undefined;
  let kept = [...result.artifacts];
  const build = (items: ArtifactReference[]): ArtifactTimelineResult => {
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
    if (lastSequence === undefined) break;
    kept = kept.filter((item) => item.sequence !== lastSequence);
  }
  return build(kept);
}

function renderGet(value: ArtifactMetadataResult, maxChars: number): RenderBlock[] {
  const lines = [
    `Omnara artifact ${value.artifactId} — digest: ${value.digest ?? 'unavailable'} (${value.contentType ?? 'unknown type'})`,
    `- agent: ${value.agentId}, project: ${value.projectId}`,
    `- filename: ${value.filename ?? 'none'}`,
    `- size: ${value.sizeBytes !== undefined ? `${value.sizeBytes} bytes` : 'unknown'}`,
    `- created: ${value.createdAt}`,
  ];
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderRead(value: ArtifactReadResult, maxChars: number): RenderBlock[] {
  const lines = [
    `Omnara artifact ${value.artifactId} — digest: ${value.digest ?? 'unavailable'} (${value.contentType ?? 'unknown type'})`,
    `- agent: ${value.agentId}, project: ${value.projectId}`,
    `- filename: ${value.filename ?? 'none'}`,
    `- size: ${value.sizeBytes !== undefined ? `${value.sizeBytes} bytes` : 'unknown'}`,
  ];
  if (value.binary) {
    lines.push('Binary content: preview omitted; metadata and digest only.');
  } else {
    lines.push(value.truncated ? 'Text preview (truncated):' : 'Text preview:');
    lines.push(value.text !== undefined && value.text.length > 0 ? value.text : '(empty)');
  }
  if (value.truncated) {
    lines.push('Output truncated; use the byte limit or metadata-only view for large artifacts.');
  }
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderTimeline(value: ArtifactTimelineResult, maxChars: number): RenderBlock[] {
  const lines = [
    `Timeline-derived artifact references for agent ${value.agentId} in project ${value.projectId} (${value.artifacts.length} reference(s) from ${value.scannedEvents} scanned event(s); not a complete artifact listing):`,
  ];
  if (value.artifacts.length === 0) lines.push('No timeline artifact references found.');
  for (const ref of value.artifacts) {
    lines.push(
      `- ${ref.artifactId} at event #${ref.sequence} block ${ref.blockIndex} (${ref.eventKind}, ${ref.eventId})`,
    );
  }
  if (value.truncated) {
    lines.push('Output truncated by maxResponseBytes; rescan with afterSequence or a smaller limit.');
  }
  if (value.nextBeforeSequence !== null) {
    lines.push(
      `Older events: call omnara_artifact with action "list_from_timeline" and beforeSequence ${value.nextBeforeSequence}.`,
    );
  }
  if (value.hasMore) {
    lines.push(
      `More events: call omnara_artifact with action "list_from_timeline" and afterSequence ${value.nextAfterSequence}.`,
    );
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
  } as const;
}

function nullableIntegerSchema() {
  return { oneOf: [{ type: 'integer' }, { type: 'null' }] } as const;
}

/** Register the Batch 4 core artifact tool and return its disposer. */
export function registerArtifactTools(
  ctx: Context,
  config: Config,
  service: OmnaraService,
): () => void {
  const limitMax = Math.max(1, Math.min(config.maxEventsPerRead, MAX_EVENTS_HARD_MAX));

  const artifactTool = defineTool({
    name: 'omnara_artifact',
    description:
      'Reads Omnara artifact metadata/digest, a bounded UTF-8 text preview, or timeline-derived artifact references from one bounded agent timeline scan. Nothing is written to local files.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: [...ARTIFACT_ACTIONS],
        description:
          'get returns metadata and digest; read returns bounded text (binary or unknown types return metadata only); list_from_timeline scans one bounded page of the agent timeline (never a global listing; no global artifact list exists).',
      },
      orgId: {
        type: 'string',
        description:
          'Organization ID (org_...). Overrides defaultOrgId; when omitted, the configured defaultOrgId is used, or the only organization visible to the credential.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...). Overrides defaultProjectId; when omitted, defaultProjectId is used. Use omnara_list_projects to find one.',
      },
      agentId: {
        type: 'string',
        required: true,
        description:
          'Agent ID (agt_...) that owns the artifact or whose timeline is scanned.',
      },
      artifactId: {
        type: 'string',
        description:
          'Artifact ID (art_...). Required for get and read; omit for list_from_timeline.',
      },
      afterSequence: {
        type: 'integer',
        description:
          'Exclusive event sequence cursor: scan events after this sequence. list_from_timeline only; cannot be combined with beforeSequence.',
      },
      beforeSequence: {
        type: 'integer',
        description:
          'Exclusive event sequence boundary: scan older events before this sequence. list_from_timeline only; cannot be combined with afterSequence.',
      },
      limit: {
        type: 'integer',
        description: `Maximum events scanned from 1 to ${limitMax} (default ${limitMax}); list_from_timeline only.`,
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
        const result = value as ArtifactResult;
        if (result.action === 'get') return renderGet(result, config.maxRenderTextChars);
        if (result.action === 'read') return renderRead(result, config.maxRenderTextChars);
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
          if (
            args.afterSequence !== undefined ||
            args.beforeSequence !== undefined ||
            args.limit !== undefined
          ) {
            throw invalid(
              'afterSequence, beforeSequence, and limit are only supported for list_from_timeline.',
            );
          }
          const requiredAgentId = requireId(agentId, 'agentId');
          const requiredArtifactId = requireId(artifactId, 'artifactId');
          const client = await service.resolveClient(ctx);
          const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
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
            const result: ArtifactMetadataResult = {
              action: 'get',
              ...metadata,
            };
            return redactDeep(result);
          }

          const contentResponse = (await omnaraSdk.getArtifactContent({
            client,
            path,
            parseAs: 'blob' as const,
            ...signalOption,
          })) as unknown as { data?: unknown; response?: Response };
          const headerType = contentResponse.response?.headers.get('content-type') ?? undefined;
          const headerDigest = contentResponse.response?.headers.get(FILE_DIGEST_HEADER) ?? undefined;
          const effectiveContentType = metadata.contentType ?? headerType;
          const textLike =
            isTextContentType(metadata.contentType) || isTextContentType(headerType);
          const jsonLike =
            isJsonContentType(metadata.contentType) ||
            isJsonContentType(headerType) ||
            isJsonContentType(effectiveContentType);
          if (textLike && jsonLike) {
            const normalizedType = baseContentType(effectiveContentType) ?? 'application/json';
            throw new Error(
              `Artifact content type ${normalizedType} is not previewed; use omnara_artifact action "get" for metadata and digest.`,
            );
          }
          const conversion = await convertContentToText(contentResponse.data, textLike);
          const digest =
            metadata.digest ??
            (headerDigest !== undefined
              ? boundText(headerDigest, METADATA_TEXT_MAX_BYTES)
              : undefined);
          const common = {
            action: 'read' as const,
            artifactId: metadata.artifactId,
            orgId: metadata.orgId,
            projectId: metadata.projectId,
            agentId: metadata.agentId,
            ...(effectiveContentType !== undefined
              ? {
                  contentType:
                    metadata.contentType ??
                    boundText(effectiveContentType, METADATA_TEXT_MAX_BYTES),
                }
              : {}),
            ...(metadata.filename !== undefined ? { filename: metadata.filename } : {}),
            ...(digest !== undefined ? { digest } : {}),
            ...(metadata.sizeBytes !== undefined ? { sizeBytes: metadata.sizeBytes } : {}),
            createdAt: metadata.createdAt,
          };

          if (conversion.ok) {
            const limited = truncateToBytes(
              redactSecrets(conversion.text),
              config.maxEventTextBytes,
            );
            const result: ArtifactReadResult = {
              ...common,
              binary: false,
              text: limited.text,
              truncated: limited.truncated,
            };
            return redactDeep(capReadResult(result, config.maxResponseBytes));
          }

          const result: ArtifactReadResult = {
            ...common,
            binary: true,
            truncated: false,
          };
          return redactDeep(result);
        }

        if (artifactId !== undefined) throw invalid('artifactId is only supported for get and read.');
        const requiredAgentId = requireId(agentId, 'agentId');
        const afterSequence = parseSequence(args.afterSequence, 'afterSequence');
        const beforeSequence = parseSequence(args.beforeSequence, 'beforeSequence');
        if (afterSequence !== undefined && beforeSequence !== undefined) {
          throw invalid('afterSequence and beforeSequence cannot be combined.');
        }
        const limit = parseScanLimit(args.limit, config.maxEventsPerRead);
        const client = await service.resolveClient(ctx);
        const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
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
          .sort(
            (a, b) =>
              a.sequence - b.sequence ||
              a.blockIndex - b.blockIndex ||
              a.artifactId.localeCompare(b.artifactId) ||
              a.eventId.localeCompare(b.eventId),
          );
        const nextBefore = response.data.next_before_sequence ?? null;
        const result: ArtifactTimelineResult = {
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
        return redactDeep(
          capTimelineResult(result, config.maxResponseBytes, {
            ...(afterSequence !== undefined ? { requestAfterSequence: afterSequence } : {}),
            ...(beforeSequence !== undefined ? { requestBeforeSequence: beforeSequence } : {}),
          }),
        );
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw normalizeToolError(error);
      }
    },
  });

  return ctx.tools.register(artifactTool);
}
