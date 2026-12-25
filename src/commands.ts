import type { Context } from '@deepseek-ai/cordis';
import type {
  CommandDefinition,
  CommandInvocation,
  CommandResult,
} from '@deepseek-ai/dsh-commands';
import type { Config } from './config.js';
import { normalizeOmnaraError } from './client.js';
import type { OmnaraService, WatchSummary } from './service.js';
import {
  formatAuthStatusText,
  formatLoginPollText,
  formatLoginStartText,
  formatLogoutText,
} from './tools/auth.js';
import { renderTextBlock } from './tool-helpers.js';

export const OMNARA_COMMAND_NAME = 'omnara';

export const OMNARA_COMMAND_USAGE = [
  'Usage: /omnara <subcommand>',
  'Subcommands:',
  '  status - show Omnara credential, sign-in status, and pending logins',
  '  login - start a device-code sign-in; finish with /omnara poll <loginSessionId>',
  '  poll [loginSessionId] - check a pending login; picks the only pending session when omitted',
  '  logout - remove the host credential and clear pending logins',
  '  watches - list host-side Omnara watch states',
  '',
  'When interactive tool approvals are disabled (ask auto-denied), use /omnara login → /omnara poll',
  '(or set OMNARA_TOKEN in dsh credentials, or set permissionMode: allow-all).',
  'A standalone omnara CLI login is not read by dsh-omnara (it reads only ctx.credentials).',
].join('\n');

const COMMAND_DESCRIPTION =
  'Inspect Omnara sign-in status, start login, poll a pending login, or logout, and list host-side watches.';

const COMMAND_INPUT_HINT = 'status | login | poll [loginSessionId] | logout | watches';

const LOGIN_SESSION_ID_PATTERN = /^login_[A-Za-z0-9_-]{1,128}$/u;

function boundCommandText(text: string, maxChars: number): string {
  return renderTextBlock(text, maxChars)[0]?.text ?? '';
}

function success(text: string, config: Config): CommandResult {
  return { kind: 'success', text: boundCommandText(text, config.maxRenderTextChars) };
}

function failure(text: string, config: Config): CommandResult {
  const bounded = boundCommandText(text, config.maxRenderTextChars);
  return {
    kind: 'error',
    text: bounded.trim().length > 0 ? bounded : '/omnara failed.',
  };
}

function parseCommandInput(rawInput: string): { subcommand: string; args: string[] } {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0) return { subcommand: 'help', args: [] };
  const [token = '', ...args] = trimmed.split(/\s+/u);
  return { subcommand: token.toLowerCase(), args };
}

function parsePollArgs(
  args: readonly string[],
): { ok: true; loginSessionId?: string } | { ok: false; message: string } {
  if (args.length === 0) return { ok: true };
  if (args.length > 1) {
    return {
      ok: false,
      message:
        'Pass one loginSessionId after /omnara poll; start a login with /omnara login if you need one.',
    };
  }
  const candidate = args[0] ?? '';
  if (candidate.length === 0 || !LOGIN_SESSION_ID_PATTERN.test(candidate)) {
    return {
      ok: false,
      message:
        'Invalid loginSessionId. Pass the opaque loginSessionId printed by /omnara login (or omnara_login_start); do not include spaces or tokens.',
    };
  }
  return { ok: true, loginSessionId: candidate };
}

async function handlePollCommand(
  authCtx: Pick<Context, 'credentials'>,
  config: Config,
  service: OmnaraService,
  invocation: CommandInvocation,
  args: readonly string[],
): Promise<CommandResult> {
  const parsed = parsePollArgs(args);
  if (!parsed.ok) return failure(parsed.message, config);

  let loginSessionId = parsed.loginSessionId;
  if (loginSessionId === undefined) {
    const pending = service.listPendingLogins();
    if (pending.length === 0) {
      return success(
        'No pending Omnara login. Start one with /omnara login, approve it in the browser, and finish with /omnara poll.',
        config,
      );
    }
    if (pending.length > 1) {
      const lines = [
        `Multiple pending Omnara logins (${pending.length}); pass one to /omnara poll <loginSessionId> (never guessed):`,
      ];
      for (const entry of pending) {
        lines.push(`- ${entry.loginSessionId} (expires ${entry.expiresAt})`);
      }
      return success(lines.join('\n'), config);
    }
    loginSessionId = pending[0]?.loginSessionId;
    if (loginSessionId === undefined) {
      return success(
        'No pending Omnara login. Start one with /omnara login, approve it in the browser, and finish with /omnara poll.',
        config,
      );
    }
  }

  if (invocation.signal.aborted) {
    return failure('The /omnara command was aborted; the pending login session was preserved.', config);
  }
  const result = await service.pollLogin(authCtx, loginSessionId, invocation.signal);
  if (invocation.signal.aborted && result.status === 'pending') {
    return failure('The /omnara command was aborted; the pending login session was preserved.', config);
  }
  return success(formatLoginPollText(result), config);
}

function formatWatches(watches: readonly WatchSummary[]): string {
  if (watches.length === 0) {
    return 'No Omnara watches are known on this host. Start one with omnara_watch_agent action "start".';
  }
  const lines = [`Omnara watches (${watches.length}):`];
  for (const watch of watches) {
    const parts = [
      watch.agentId,
      watch.active ? 'active' : 'inactive',
      `connection: ${watch.connectionState}`,
      `lastSavedSequence: ${watch.lastSavedSequence}`,
      `bufferedEvents: ${watch.bufferedEvents}`,
      `pendingInteraction: ${String(watch.pendingInteraction)}`,
    ];
    if (watch.wakeMode !== undefined) {
      parts.push(`wake: ${watch.wakeMode}${watch.wakePaused === true ? ' (paused)' : ''}`);
      if (watch.wakePausedReason !== undefined) {
        parts.push(`pausedReason: ${watch.wakePausedReason}`);
      }
    }
    lines.push(`- ${parts.join(', ')}`);
  }
  return lines.join('\n');
}

async function handleOmnaraCommand(
  authCtx: Pick<Context, 'credentials'>,
  config: Config,
  service: OmnaraService,
  invocation: CommandInvocation,
): Promise<CommandResult> {
  try {
    if (invocation.signal.aborted) {
      return failure('The /omnara command was aborted.', config);
    }
    const { subcommand, args } = parseCommandInput(invocation.rawInput);
    if (subcommand === 'help') {
      return success(OMNARA_COMMAND_USAGE, config);
    }
    if (subcommand === 'status') {
      const status = await service.checkStatus(authCtx, invocation.signal);
      return success(formatAuthStatusText(status), config);
    }
    if (subcommand === 'login') {
      const started = await service.startLogin(authCtx, invocation.signal);
      return success(formatLoginStartText(started), config);
    }
    if (subcommand === 'poll') {
      return await handlePollCommand(authCtx, config, service, invocation, args);
    }
    if (subcommand === 'logout') {
      const loggedOut = await service.logout(authCtx, invocation.signal);
      return success(formatLogoutText(loggedOut), config);
    }
    if (subcommand === 'watches') {
      return success(formatWatches(service.listWatches()), config);
    }
    return failure(`Unknown /omnara subcommand.\n${OMNARA_COMMAND_USAGE}`, config);
  } catch (error) {
    const normalized = normalizeOmnaraError(error);
    const message = normalized.message.trim().length > 0 ? normalized.message : 'unexpected error';
    return failure(`/omnara failed: ${message}`, config);
  }
}

/**
 * Build the human-facing `/omnara` command definition. Commands run in the UI
 * command plane and never reach the model, so they add zero model tokens.
 */
export function buildOmnaraCommand(
  authCtx: Pick<Context, 'credentials'>,
  config: Config,
  service: OmnaraService,
): CommandDefinition {
  return {
    name: OMNARA_COMMAND_NAME,
    description: COMMAND_DESCRIPTION,
    input: { hint: COMMAND_INPUT_HINT },
    handler: (invocation) => handleOmnaraCommand(authCtx, config, service, invocation),
  };
}

/** Register the global `/omnara` command and return its disposer. */
export function registerOmnaraCommand(
  commandsCtx: Pick<Context, 'commands'>,
  authCtx: Pick<Context, 'credentials'>,
  config: Config,
  service: OmnaraService,
): () => void {
  const dispose = commandsCtx.commands.register(buildOmnaraCommand(authCtx, config, service));
  return () => {
    dispose();
  };
}
