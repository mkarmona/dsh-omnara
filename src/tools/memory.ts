import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { registerMemoryFileTool } from './memory-files.js';
import { registerMemoryStoreTool } from './memory-stores.js';

/** Register the Batch 4b memory store and memory file tools and return their disposer. */
export function registerMemoryTools(
  ctx: Context,
  config: Config,
  service: OmnaraService,
): () => void {
  const disposers = [
    registerMemoryStoreTool(ctx, config, service),
    registerMemoryFileTool(ctx, config, service),
  ];
  return () => {
    for (const dispose of disposers.reverse()) dispose();
  };
}
