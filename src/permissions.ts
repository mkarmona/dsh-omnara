import type { Context } from '@deepseek-ai/cordis';
import type { Config, PermissionMode } from './config.js';

export type PermissionDecision = 'allow' | 'ask';

const READ_ONLY_TOOLS = new Set([
  'omnara_auth_status',
  'omnara_list_projects',
  'omnara_list_resources',
  'omnara_list_agents',
  'omnara_get_agent',
  'omnara_read_timeline',
  'omnara_wait_for_update',
]);

function actionOf(args: unknown): string | undefined {
  if (typeof args !== 'object' || args === null || !('action' in args)) return undefined;
  const action = (args as { action?: unknown }).action;
  return typeof action === 'string' ? action : undefined;
}

/**
 * Classify one tool call for the configured permission mode. Only omnara
 * tools are policy subjects here; non-omnara tools always read as allowed and
 * the gate delegates them to the next waterfall listener.
 */
export function classifyPermission(
  toolName: string,
  args: unknown,
  mode: PermissionMode,
): PermissionDecision {
  if (!toolName.startsWith('omnara_')) return 'allow';
  if (mode === 'allow-all') return 'allow';
  if (mode === 'ask-all') return 'ask';

  if (toolName === 'omnara_interactions') {
    return actionOf(args) === 'list' ? 'allow' : 'ask';
  }
  if (toolName === 'omnara_artifact') {
    const action = actionOf(args);
    return action === 'get' || action === 'read' || action === 'list_from_timeline'
      ? 'allow'
      : 'ask';
  }
  if (toolName === 'omnara_watch_agent') {
    return actionOf(args) === 'status' ? 'allow' : 'ask';
  }
  if (READ_ONLY_TOOLS.has(toolName)) return 'allow';
  return 'ask';
}

/**
 * Register the `tools/pre-execute` waterfall gate. Non-omnara calls pass
 * through unchanged; Omnara calls either delegate as allowed or return an
 * `ask` decision that dsh denies automatically when no approval service is
 * available (fail closed).
 */
export function registerPermissionGate(
  ctx: Pick<Context, 'on'>,
  config: Pick<Config, 'permissionMode'>,
): () => void {
  const dispose = ctx.on('tools/pre-execute', async (exec, next) => {
    if (!exec.name.startsWith('omnara_')) return next();
    if (exec.signal.aborted) return { kind: 'cancel' };
    const decision = classifyPermission(exec.name, exec.arguments, config.permissionMode);
    if (decision === 'allow') return next();
    return {
      kind: 'ask',
      reason: `Omnara tool ${exec.name} requires approval in ${config.permissionMode} mode.`,
      displayReason: { en: `Allow Omnara to run ${exec.name}?` },
    };
  });
  return () => {
    dispose();
  };
}
