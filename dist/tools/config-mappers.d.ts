import type { AgentConfigDefinitionTool, CreateAgentConfigRequest } from '@omnara/sdk';
export declare const MAX_CONFIG_SOURCE_BYTES = 1048576;
export declare const MAX_INITIAL_INPUT_BYTES = 1048576;
export declare const MAX_LAUNCH_TOOLS_BYTES = 1048576;
export declare const MAX_LAUNCH_TOOL_DESCRIPTION_CHARS = 4096;
export declare const MAX_CONFIG_GET_SOURCE_BYTES = 8192;
export declare const MAX_CONFIG_TOOL_NAMES = 50;
export declare const MAX_LAUNCH_BUDGETS = 4;
export declare const MAX_BUDGET_AMOUNT_CHARS = 32;
export declare const MAX_PROVIDER_OPTIONS_BYTES = 65536;
export type ConfigSourceFormat = 'yaml' | 'json';
export interface ParsedConfigSource {
    sdk: CreateAgentConfigRequest;
    sourceFormat: ConfigSourceFormat;
    sourceBytes: number;
}
export type ParsedLaunchTools = {
    sdk: {
        [key: string]: AgentConfigDefinitionTool;
    };
    toolNames: string[];
    toolCount: number;
    bytes: number;
};
export interface ParsedBudget {
    interval: 'day' | 'week' | 'month' | 'lifetime';
    amountUsd: string;
}
export interface ParsedBudgets {
    sdk: Array<{
        interval: ParsedBudget['interval'];
        amount_usd: string;
    }>;
    intervals: string[];
    count: number;
}
export interface ParsedInitialInput {
    sdk: {
        content_blocks: Array<{
            type: 'text';
            text: string;
        }>;
    };
    bytes: number;
}
/** Reject fields outside the explicit allow-list (defense in depth beyond the tool schema). */
export declare function rejectUnknownKeys(value: Record<string, unknown>, allowed: readonly string[], label: string): void;
/**
 * Validate a config source accepted by createAgent (`config_source`) and
 * updateAgentConfig. JSON objects are accepted only with sourceFormat "json";
 * YAML requires non-empty text. Bounded to 1 MiB (UTF-8 / canonical JSON).
 */
export declare function parseConfigSource(value: unknown, label?: string): ParsedConfigSource | undefined;
/**
 * Validate launch-only `tools` entries: only integration tool names
 * (`int__<integration>__<operation>`), `list_interaction_handlers`, or
 * `set_interaction_handler`, each a plain object with known tool definition
 * fields. Bounded and mapped to the SDK map shape.
 */
export declare function parseLaunchTools(value: unknown): ParsedLaunchTools | undefined;
/** Validate launch `budgets`: one entry per interval, positive decimal USD amount. */
export declare function parseLaunchBudgets(value: unknown): ParsedBudgets | undefined;
/**
 * Launch initial input supports text only (`AgentLaunchInitialInput` accepts
 * `content_blocks: TextContentBlock[]` in SDK 0.1.67; media/artifact refs are out
 * of scope). Rejects unknown fields and caps combined text at 1 MiB.
 */
export declare function parseLaunchInitialInput(value: unknown): ParsedInitialInput | undefined;
/** Validate an optional plain JSON object (provider config / provider options) with a byte cap. */
export declare function parseOptionalJsonObject(value: unknown, label: string, maxBytes: number): Record<string, unknown> | undefined;
export interface AgentConfigSummary {
    agentConfigId: string;
    orgId: string;
    projectId: string;
    sourceFormat?: ConfigSourceFormat;
    effectiveDefinitionHash: string;
    instructionHash?: string;
    modelProvider?: string;
    modelName?: string;
    providerModelSlug?: string;
    contextWindowTokens?: number;
    supportsTools?: boolean;
    supportsReasoning?: boolean;
    toolCount?: number;
    toolNames?: string[];
    omittedTools?: number;
    createdAt: string;
    source?: string;
    sourceBytes?: number;
    sourceTruncated?: boolean;
}
/** Map one SDK `AgentConfig` into a bounded, redacted summary. */
export declare function mapAgentConfigSummary(config: {
    id?: unknown;
    org_id?: unknown;
    project_id?: unknown;
    source?: unknown;
    source_format?: unknown;
    effective_definition_hash?: unknown;
    instruction_hash?: unknown;
    model?: {
        provider_config?: unknown;
        name?: unknown;
        provider_model_slug?: unknown;
        context_window_tokens?: unknown;
        supports_tools?: unknown;
        supports_reasoning?: unknown;
    };
    created_at?: unknown;
    compiled_definition?: {
        tools?: unknown;
    };
}, options?: {
    includeSource?: boolean;
}): AgentConfigSummary;
export declare function configSummarySchema(includeSource: boolean): {
    type: "object";
    additionalProperties: boolean;
    properties: {
        source?: {
            type: "string";
        } | undefined;
        sourceBytes?: {
            type: "integer";
        } | undefined;
        sourceTruncated?: {
            type: "boolean";
        } | undefined;
        action: {
            type: "string";
            const: string;
            required: true;
        };
        orgId: {
            type: "string";
            required: true;
        };
        projectId: {
            type: "string";
            required: true;
        };
        agentConfigId: {
            type: "string";
            required: true;
        };
        sourceFormat: {
            type: "string";
            enum: string[];
        };
        effectiveDefinitionHash: {
            type: "string";
            required: true;
        };
        instructionHash: {
            type: "string";
        };
        modelProvider: {
            type: "string";
        };
        modelName: {
            type: "string";
        };
        providerModelSlug: {
            type: "string";
        };
        contextWindowTokens: {
            type: "integer";
        };
        supportsTools: {
            type: "boolean";
        };
        supportsReasoning: {
            type: "boolean";
        };
        toolCount: {
            type: "integer";
        };
        toolNames: {
            type: "array";
            items: {
                type: "string";
            };
        };
        omittedTools: {
            type: "integer";
        };
        createdAt: {
            type: "string";
            required: true;
        };
    };
};
//# sourceMappingURL=config-mappers.d.ts.map