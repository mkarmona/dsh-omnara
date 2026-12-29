/** Define an own enumerable data property (safe for `__proto__` keys). */
export declare function setOwn(target: Record<string, unknown>, key: string, value: unknown): void;
/**
 * Register a short-lived secret (for example an OAuth device code) so every
 * occurrence is masked by {@link redactSecrets} until it is unregistered.
 * Returns a disposer; registering an empty or whitespace-only value is a no-op.
 */
export declare function registerEphemeralSecret(value: string): () => void;
export declare function unregisterEphemeralSecret(value: string): void;
export declare function clearEphemeralSecrets(): void;
/**
 * Mask bearer tokens, Omnara API keys, and registered ephemeral secrets in
 * text that may reach a model, UI, log, or error message. Non-string input is
 * coerced safely so redaction never throws.
 */
export declare function redactSecrets(text: unknown): string;
//# sourceMappingURL=redact.d.ts.map