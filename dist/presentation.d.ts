import type { GenericCallView, GenericResultView, ToolResult } from '@deepseek-ai/dsh-tools';
/** Shared byte cap for redacted integration-settings previews. */
export declare const MAX_SETTINGS_PREVIEW_BYTES = 512;
/**
 * Serialize integration settings after redacting every string value and key,
 * then redact the serialized JSON again (covers JSON escaping) before bounding
 * to `maxBytes`. Redaction always runs before truncation.
 */
export declare function redactedSettingsPreview(value: unknown, maxBytes?: number): {
    text: string;
    truncated: boolean;
};
/** Pure pending-call view for one tool call; unknown tools return undefined. */
export declare function presentCall(toolName: string, args: unknown): GenericCallView | undefined;
/** Pure completed-call view: bounded, secret-redacted text projection of the result. */
export declare function presentResult(toolName: string, args: unknown, result: ToolResult, maxChars?: number): GenericResultView | undefined;
/** Bind a tool name and render budget into defineTool-compatible presenters. */
export declare function presentersFor(toolName: string, maxChars: number): {
    presentCall: (args: unknown) => GenericCallView | undefined;
    presentResult: (args: unknown, result: ToolResult) => GenericResultView | undefined;
};
//# sourceMappingURL=presentation.d.ts.map