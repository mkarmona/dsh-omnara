import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { MUTATION_TIMEOUT_MS, READ_TIMEOUT_MS, OmnaraInvalidArgumentError, assertNotAborted, explicitId, normalizeToolError, redactDeep, renderTextBlock, resolveIdempotencyKey, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { mapAgentConfigSummary, parseConfigSource, } from './config-mappers.js';
import { presentersFor } from '../presentation.js';
const CONFIG_ACTIONS = ['get', 'update'];
function invalid(message) {
    return new OmnaraInvalidArgumentError(message);
}
function parseAction(value) {
    if (typeof value !== 'string' || !CONFIG_ACTIONS.includes(value)) {
        throw invalid('action must be "get" or "update".');
    }
    return value;
}
function configSummaryOutputProperties() {
    return {
        agentConfigId: { type: 'string', required: true },
        sourceFormat: { type: 'string', enum: ['yaml', 'json'] },
        effectiveDefinitionHash: { type: 'string', required: true },
        instructionHash: { type: 'string' },
        modelProvider: { type: 'string' },
        modelName: { type: 'string' },
        providerModelSlug: { type: 'string' },
        contextWindowTokens: { type: 'integer' },
        supportsTools: { type: 'boolean' },
        supportsReasoning: { type: 'boolean' },
        toolCount: { type: 'integer' },
        toolNames: { type: 'array', items: { type: 'string' } },
        omittedTools: { type: 'integer' },
        createdAt: { type: 'string', required: true },
    };
}
function renderConfigGet(value, maxChars) {
    const lines = [
        `Agent config ${value.agentConfigId} in project ${value.projectId}:`,
        `Hash: ${value.effectiveDefinitionHash}`,
    ];
    if (value.modelProvider !== undefined || value.modelName !== undefined) {
        const model = `${value.modelProvider ?? '?'}/${value.modelName ?? '?'}`;
        const slug = value.providerModelSlug !== undefined ? ` (${value.providerModelSlug})` : '';
        const capabilities = [
            value.contextWindowTokens !== undefined
                ? `context ${value.contextWindowTokens}`
                : undefined,
            value.supportsTools !== undefined ? `tools ${String(value.supportsTools)}` : undefined,
            value.supportsReasoning !== undefined
                ? `reasoning ${String(value.supportsReasoning)}`
                : undefined,
        ].filter((part) => part !== undefined);
        lines.push(`Model: ${model}${slug}${capabilities.length > 0 ? `; ${capabilities.join(', ')}` : ''}`);
    }
    if (value.toolCount !== undefined) {
        const names = value.toolNames ?? [];
        const shown = names.length > 0 ? names.join(', ') : '(none)';
        const more = value.omittedTools !== undefined ? ` (+${value.omittedTools} more omitted)` : '';
        lines.push(`Compiled tools (${value.toolCount}): ${shown}${more}`);
    }
    if (value.sourceFormat !== undefined)
        lines.push(`Source format: ${value.sourceFormat}`);
    if (value.source !== undefined) {
        const bytes = value.sourceBytes ?? 0;
        const truncated = value.sourceTruncated === true ? ' [truncated]' : '';
        lines.push(`Source (${bytes} bytes${truncated}):`, value.source);
    }
    lines.push(`Created: ${value.createdAt}`);
    return renderTextBlock(lines.join('\n'), maxChars);
}
function renderConfigUpdate(value, maxChars) {
    const lines = [
        `Updated agent config for agent ${value.agentId}: config ${value.agentConfigId}.`,
        `Input: ${value.inputId} (${value.inputState}); event: ${value.eventId}`,
        `Retry key: ${value.idempotencyKey}`,
    ];
    if (value.expectedCurrentConfigId !== undefined) {
        lines.push(`Matched expected config: ${value.expectedCurrentConfigId}`);
    }
    if (value.modelProvider !== undefined || value.modelName !== undefined) {
        lines.push(`Model: ${value.modelProvider ?? '?'}/${value.modelName ?? '?'}`);
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
function configConflictHint(agentId, expectedCurrentConfigId) {
    const expected = expectedCurrentConfigId !== undefined
        ? ` (expectedCurrentConfigId ${redactSecrets(expectedCurrentConfigId)})`
        : '';
    return `The agent config changed concurrently${expected}; re-read the current config with omnara_agent_config(action: "get", agentConfigId) or omnara_get_agent(currentConfigId), then retry update with the fresh expectedCurrentConfigId.`;
}
/** Register the omnara_agent_config tool and return its disposer. */
export function registerAgentConfigTool(ctx, config, service) {
    const agentConfigTool = defineTool({
        name: 'omnara_agent_config',
        ...presentersFor('omnara_agent_config', config.maxRenderTextChars),
        description: 'Read one Omnara agent config by ID, or replace an active agent\'s config without restarting its conversation. Update accepts YAML/JSON source plus optional expectedCurrentConfigId optimistic concurrency, returns the new config/input/event IDs, and preserves upstream 409 conflict and 422 field-issue diagnostics.',
        parameters: {
            action: {
                type: 'string',
                enum: CONFIG_ACTIONS,
                required: true,
                description: 'get reads one config by agentConfigId; update replaces one agent\'s config by agentId.',
            },
            orgId: {
                type: 'string',
                description: 'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
            },
            projectId: {
                type: 'string',
                description: 'Project ID (proj_...). Overrides the /omnara use session default and defaultProjectId; find one with omnara_list_projects.',
            },
            agentConfigId: {
                type: 'string',
                description: 'Agent config ID (acfg_...) for get; list via omnara_get_agent currentConfigId. Rejected for update.',
            },
            agentId: {
                type: 'string',
                description: 'Agent ID (agt_...) whose live config is replaced by update. Rejected for get.',
            },
            source: {
                type: 'json',
                description: 'For update: complete config source text (YAML or JSON), or a JSON object when sourceFormat is "json". At most 1 MiB UTF-8/JSON bytes.',
            },
            sourceFormat: {
                type: 'string',
                enum: ['yaml', 'json'],
                description: 'For update: source encoding, "yaml" or "json" (required with source).',
            },
            expectedCurrentConfigId: {
                type: 'string',
                description: 'For update: optimistic concurrency guard (expected_current_config_id). If the agent no longer runs this config, the API returns 409 with a conflict hint/current digest.',
            },
            idempotencyKey: {
                type: 'string',
                description: 'Optional 1-255 character caller key for update; reuse it when retrying after a disconnect.',
            },
        },
        timeoutMs: MUTATION_TIMEOUT_MS,
        isConcurrencySafe: (args) => typeof args === 'object' && args !== null && args.action === 'get',
        output: {
            schema: {
                oneOf: [
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'get', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            ...configSummaryOutputProperties(),
                            source: { type: 'string' },
                            sourceBytes: { type: 'integer' },
                            sourceTruncated: { type: 'boolean' },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'update', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            agentId: { type: 'string', required: true },
                            ...configSummaryOutputProperties(),
                            inputId: { type: 'string', required: true },
                            inputState: { type: 'string', required: true },
                            eventId: { type: 'string', required: true },
                            idempotencyKey: { type: 'string', required: true },
                            expectedCurrentConfigId: { type: 'string' },
                        },
                    },
                ],
            },
            render(_args, value) {
                const result = value;
                return result.action === 'get'
                    ? renderConfigGet(result, config.maxRenderTextChars)
                    : renderConfigUpdate(result, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs(args);
                const action = parseAction(args.action);
                const agentConfigId = explicitId(args.agentConfigId, 'agentConfigId');
                const agentId = explicitId(args.agentId, 'agentId');
                const expectedCurrentConfigId = explicitId(args.expectedCurrentConfigId, 'expectedCurrentConfigId');
                if (action === 'get') {
                    if (args.agentId !== undefined)
                        throw invalid('agentId is only supported for update.');
                    if (args.source !== undefined)
                        throw invalid('source is only supported for update.');
                    if (args.sourceFormat !== undefined) {
                        throw invalid('sourceFormat is only supported for update.');
                    }
                    if (args.expectedCurrentConfigId !== undefined) {
                        throw invalid('expectedCurrentConfigId is only supported for update.');
                    }
                    if (args.idempotencyKey !== undefined) {
                        throw invalid('idempotencyKey is only supported for update.');
                    }
                    if (agentConfigId === undefined) {
                        throw invalid('agentConfigId is required for get.');
                    }
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const signalOption = exec.signal !== undefined ? { signal: exec.signal } : {};
                    const response = await omnaraSdk.getAgentConfig({
                        client,
                        path: { orgID: orgId, projectID: projectId, agentConfigID: agentConfigId },
                        ...signalOption,
                    });
                    const summary = mapAgentConfigSummary(response.data, { includeSource: true });
                    const result = {
                        action: 'get',
                        ...summary,
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                    };
                    return redactDeep(result);
                }
                if (args.agentConfigId !== undefined) {
                    throw invalid('agentConfigId is only supported for get.');
                }
                if (agentId === undefined)
                    throw invalid('agentId is required for update.');
                if (args.source === undefined)
                    throw invalid('source is required for update.');
                if (args.sourceFormat === undefined) {
                    throw invalid('sourceFormat is required for update.');
                }
                const parsedSource = parseConfigSource({ source: args.source, sourceFormat: args.sourceFormat }, 'config');
                if (parsedSource === undefined)
                    throw invalid('source and sourceFormat are required for update.');
                const idempotencyKey = resolveIdempotencyKey(args.idempotencyKey, () => service.nextIdempotencyKey());
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const signalOption = exec.signal !== undefined ? { signal: exec.signal } : {};
                let response;
                try {
                    response = await omnaraSdk.updateAgentConfig({
                        client,
                        path: { orgID: orgId, projectID: projectId, agentID: agentId },
                        body: {
                            source: parsedSource.sdk.source,
                            source_format: parsedSource.sdk.source_format,
                            ...(expectedCurrentConfigId !== undefined
                                ? { expected_current_config_id: expectedCurrentConfigId }
                                : {}),
                        },
                        headers: { 'Idempotency-Key': idempotencyKey },
                        ...signalOption,
                    });
                }
                catch (error) {
                    throw normalizeToolError(error, configConflictHint(agentId, expectedCurrentConfigId));
                }
                const summary = mapAgentConfigSummary(response.data.agent_config);
                const input = response.data.agent_input;
                const result = {
                    action: 'update',
                    ...summary,
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    agentId: redactSecrets(agentId),
                    inputId: redactSecrets(typeof input?.id === 'string' ? input.id : ''),
                    inputState: redactSecrets(typeof input?.state === 'string' ? input.state : ''),
                    eventId: redactSecrets(response.data.event_id),
                    idempotencyKey: redactSecrets(idempotencyKey),
                    ...(expectedCurrentConfigId !== undefined
                        ? { expectedCurrentConfigId: redactSecrets(expectedCurrentConfigId) }
                        : {}),
                };
                return redactDeep(result);
            }
            catch (error) {
                if (error instanceof Error && error.name === 'AbortError')
                    throw error;
                throw normalizeToolError(error);
            }
        },
    });
    return ctx.tools.register(agentConfigTool);
}
//# sourceMappingURL=agent-config.js.map