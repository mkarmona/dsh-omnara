/** Define an own enumerable data property (safe for `__proto__` keys). */
export function setOwn(target, key, value) {
    Object.defineProperty(target, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
    });
}
const REDACTION_MASK = '[REDACTED]';
const OMNARA_TOKEN_PATTERN = /omnara_(?:pat|org)_v1_[A-Za-z0-9._~+=\/%-]+/gi;
const BEARER_PATTERN = /\bBearer\s+(?:"[^"]*"|'[^']*'|["']?[^\s"',;)\[\]\\}<>]+)/gi;
const ephemeralSecrets = new Set();
function variantsOf(value) {
    const encoded = encodeURIComponent(value);
    return encoded === value ? [value] : [value, encoded];
}
/**
 * Register a short-lived secret (for example an OAuth device code) so every
 * occurrence is masked by {@link redactSecrets} until it is unregistered.
 * Returns a disposer; registering an empty or whitespace-only value is a no-op.
 */
export function registerEphemeralSecret(value) {
    if (value.trim().length === 0)
        return () => { };
    const variants = variantsOf(value);
    for (const variant of variants)
        ephemeralSecrets.add(variant);
    let active = true;
    return () => {
        if (!active)
            return;
        active = false;
        for (const variant of variants)
            ephemeralSecrets.delete(variant);
    };
}
export function unregisterEphemeralSecret(value) {
    if (value.trim().length === 0)
        return;
    for (const variant of variantsOf(value))
        ephemeralSecrets.delete(variant);
}
export function clearEphemeralSecrets() {
    ephemeralSecrets.clear();
}
/**
 * Mask bearer tokens, Omnara API keys, and registered ephemeral secrets in
 * text that may reach a model, UI, log, or error message. Non-string input is
 * coerced safely so redaction never throws.
 */
export function redactSecrets(text) {
    let result = typeof text === 'string' ? text : String(text ?? '');
    result = result.replace(BEARER_PATTERN, `Bearer ${REDACTION_MASK}`);
    if (ephemeralSecrets.size > 0) {
        const ordered = [...ephemeralSecrets].sort((a, b) => b.length - a.length);
        for (const secret of ordered) {
            if (secret.length === 0)
                continue;
            result = result.split(secret).join(REDACTION_MASK);
        }
    }
    result = result.replace(OMNARA_TOKEN_PATTERN, REDACTION_MASK);
    return result;
}
//# sourceMappingURL=redact.js.map