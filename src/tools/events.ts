import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { registerTimelineTool } from './timeline.js';
import { registerWatchAgentTool, registerWaitForUpdateTool } from './watch.js';

/**
 * Register the Batch 3 timeline, watch, and wait tools and return their shared
 * disposer. Implementation lives in `tools/timeline.ts` and `tools/watch.ts`.
 */
export function registerEventTools(
  ctx: Context,
  config: Config,
  service: OmnaraService,
): () => void {
  const disposers = [
    registerTimelineTool(ctx, config, service),
    registerWatchAgentTool(ctx, config, service),
    registerWaitForUpdateTool(ctx, config, service),
  ];
  return () => {
    for (const dispose of disposers.reverse()) dispose();
  };
}
