import { registerMemoryFileTool } from './memory-files.js';
import { registerMemoryStoreTool } from './memory-stores.js';
/** Register the Batch 4b memory store and memory file tools and return their disposer. */
export function registerMemoryTools(ctx, config, service) {
    const disposers = [
        registerMemoryStoreTool(ctx, config, service),
        registerMemoryFileTool(ctx, config, service),
    ];
    return () => {
        for (const dispose of disposers.reverse())
            dispose();
    };
}
//# sourceMappingURL=memory.js.map