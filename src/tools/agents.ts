import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { registerAgentReadTools } from './agents-read.js';
import { registerAgentLifecycleTools } from './agents-lifecycle.js';
import { registerAgentBacklogTool } from './agent-backlog.js';

/**
 * Register the Batch 2 agent tools (read + lifecycle) plus the backlog tool and return a combined
 * disposer that unregisters exactly those registrations.
 */
export function registerAgentTools(
  ctx: Context,
  config: Config,
  service: OmnaraService,
): () => void {
  const disposeRead = registerAgentReadTools(ctx, config, service);
  const disposeLifecycle = registerAgentLifecycleTools(ctx, config, service);
  const disposeBacklog = registerAgentBacklogTool(ctx, config, service);
  return () => {
    disposeBacklog();
    disposeLifecycle();
    disposeRead();
  };
}
