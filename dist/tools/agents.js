import { registerAgentReadTools } from './agents-read.js';
import { registerAgentLifecycleTools } from './agents-lifecycle.js';
/**
 * Register the Batch 2 agent tools (read + lifecycle) and return a combined
 * disposer that unregisters exactly those registrations.
 */
export function registerAgentTools(ctx, config, service) {
    const disposeRead = registerAgentReadTools(ctx, config, service);
    const disposeLifecycle = registerAgentLifecycleTools(ctx, config, service);
    return () => {
        disposeLifecycle();
        disposeRead();
    };
}
//# sourceMappingURL=agents.js.map