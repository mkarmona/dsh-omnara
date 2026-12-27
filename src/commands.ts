import type { Context } from '@deepseek-ai/cordis';
import type {
  CommandDefinition,
  CommandInvocation,
  CommandResult,
} from '@deepseek-ai/dsh-commands';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { readOptionalString } from './config.js';
import type { Config } from './config.js';
import { normalizeOmnaraError } from './client.js';
import { redactSecrets } from './redact.js';
import type { OmnaraService, WatchSummary } from './service.js';
import {
  formatAuthStatusText,
  formatLoginPollText,
  formatLoginStartText,
  formatLogoutText,
} from './tools/auth.js';
import {
  PROJECTS_COMMAND_MAX_ORGS,
  USE_SCOPE_MAX_ORG_SCAN,
  computeScopeStatus,
  fetchVisibleOrgs,
  formatScopeSummary,
  listVisibleProjectsBounded,
  renderTextBlock,
  resolveScope,
} from './tool-helpers.js';
import type { VisibleOrg, VisibleProject } from './tool-helpers.js';

export const OMNARA_COMMAND_NAME = 'omnara';

export type OmnaraSubcommandParamKind = 'positional' | 'flag';
export type OmnaraSubcommandParamType =
  | 'string'
  | 'enum'
  | 'glob'
  | 'cursor'
  | 'boolean'
  | 'id'
  | 'session'
  | 'subcommand';

export interface OmnaraSubcommandParamSpec {
  readonly kind: OmnaraSubcommandParamKind;
  readonly name: string;
  readonly type: OmnaraSubcommandParamType;
  readonly takesValue: boolean;
  readonly required: boolean;
  readonly values?: readonly string[];
  readonly defaultValue?: string | boolean;
  readonly placeholder?: string;
  readonly description: string;
}

export interface OmnaraSubcommandContext {
  readonly authCtx: Pick<Context, 'credentials'>;
  readonly config: Config;
  readonly service: OmnaraService;
  readonly invocation: CommandInvocation;
  readonly args: readonly string[];
}

export type OmnaraSubcommandHandler = (
  context: OmnaraSubcommandContext,
) => Promise<CommandResult> | CommandResult;

export interface OmnaraSubcommandSpec {
  readonly name: string;
  readonly usage: string;
  readonly summary: string;
  readonly params: readonly OmnaraSubcommandParamSpec[];
  readonly note?: string;
  readonly handler: OmnaraSubcommandHandler;
}

const COMMAND_AGENT_ID_PATTERN = /^agt_[a-z2-7]{26}$/u;
const COMMAND_AGENTS_LIMIT = 50;

export const OMNARA_AGENTS_STATE_VALUES = [
  'running',
  'idle',
  'waiting_on_interaction',
  'archived',
] as const;

export type OmnaraAgentsState = (typeof OMNARA_AGENTS_STATE_VALUES)[number];

export const OMNARA_AGENTS_USAGE =
  'agents [--subagents] [--archived] [--state <enum>] [--name <glob>] [--cursor <c>]';
export const OMNARA_AGENTS_FLAGS_USAGE =
  '--subagents --archived --state <enum> --name <glob> --cursor <c>';

export const OMNARA_AGENTS_PARAMS = [
  {
    flag: '--subagents',
    takesValue: false,
    valueKind: 'none',
    description: 'include subagents alongside top-level agents',
  },
  {
    flag: '--archived',
    takesValue: false,
    valueKind: 'none',
    description: 'include archived agents',
  },
  {
    flag: '--state',
    takesValue: true,
    valueKind: 'enum',
    values: OMNARA_AGENTS_STATE_VALUES,
    description: 'filter by activity state (archived includes archived rows even without --archived)',
  },
  {
    flag: '--name',
    takesValue: true,
    valueKind: 'glob',
    description: 'single-token case-insensitive name glob (*, ?, \\ escapes; unquoted)',
  },
  {
    flag: '--cursor',
    takesValue: true,
    valueKind: 'cursor',
    description: 'opaque next_cursor from a previous result',
  },
] as const;

export const OMNARA_AGENTS_COMMAND = {
  subcommand: 'agents',
  usage: OMNARA_AGENTS_USAGE,
  flagsUsage: OMNARA_AGENTS_FLAGS_USAGE,
  params: OMNARA_AGENTS_PARAMS,
} as const;

const AGENTS_NAME_MAX_CHARS = 256;
const AGENTS_CURSOR_MAX_CHARS = 512;
const COMMAND_CONTROL_CHARS_PATTERN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const COMMAND_WHITESPACE_PATTERN = /\s/u;
const AGENTS_TOKEN_QUOTE_PATTERN = /["']/u;
const AGENTS_USAGE_LINE = `Usage: /omnara ${OMNARA_AGENTS_USAGE}.`;
const AGENTS_VALUE_TOKENS_HINT =
  'Values must be separate tokens (--state idle, not --state=idle).';

export interface AgentsCommandArgs {
  subagents: boolean;
  archived: boolean;
  state?: OmnaraAgentsState;
  name?: string;
  cursor?: string;
}

export type ParseAgentsArgsResult =
  | { ok: true; args: AgentsCommandArgs }
  | { ok: false; message: string };

function agentsUsageError(reason: string): string {
  return `${reason} ${AGENTS_USAGE_LINE} ${AGENTS_VALUE_TOKENS_HINT}`;
}

function agentsFlagPlaceholder(flag: string): string {
  if (flag === '--state') return '<running|idle|waiting_on_interaction|archived>';
  if (flag === '--name') return '<glob>';
  if (flag === '--cursor') return '<c>';
  return '<value>';
}

function isValidAgentsName(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= AGENTS_NAME_MAX_CHARS &&
    !COMMAND_CONTROL_CHARS_PATTERN.test(value) &&
    !COMMAND_WHITESPACE_PATTERN.test(value) &&
    !AGENTS_TOKEN_QUOTE_PATTERN.test(value)
  );
}

export function isValidAgentsCursor(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= AGENTS_CURSOR_MAX_CHARS &&
    !value.startsWith('--') &&
    !COMMAND_CONTROL_CHARS_PATTERN.test(value) &&
    !COMMAND_WHITESPACE_PATTERN.test(value) &&
    !AGENTS_TOKEN_QUOTE_PATTERN.test(value)
  );
}

export function parseAgentsArgs(args: readonly string[]): ParseAgentsArgsResult {
  const parsed: AgentsCommandArgs = { subagents: false, archived: false };
  const seen = new Set<string>();
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index] ?? '';
    const param = OMNARA_AGENTS_PARAMS.find((candidate) => candidate.flag === token);
    if (param === undefined) {
      if (token.startsWith('-')) {
        return { ok: false, message: agentsUsageError('Unknown /omnara agents flag.') };
      }
      return { ok: false, message: agentsUsageError('Unexpected argument.') };
    }
    if (seen.has(param.flag)) {
      return {
        ok: false,
        message: `Duplicate /omnara agents flag ${param.flag}; pass each flag at most once. ${AGENTS_USAGE_LINE}`,
      };
    }
    seen.add(param.flag);
    if (!param.takesValue) {
      if (param.flag === '--subagents') parsed.subagents = true;
      else if (param.flag === '--archived') parsed.archived = true;
      continue;
    }
    const value = args[index + 1];
    if (value === undefined || value.startsWith('--')) {
      return {
        ok: false,
        message: `Missing value for ${param.flag}. Pass ${param.flag} ${agentsFlagPlaceholder(param.flag)} after /omnara agents; ${AGENTS_VALUE_TOKENS_HINT} ${AGENTS_USAGE_LINE}`,
      };
    }
    index += 1;
    if (param.flag === '--state') {
      if (!(OMNARA_AGENTS_STATE_VALUES as readonly string[]).includes(value)) {
        return {
          ok: false,
          message: `Invalid --state value. Allowed values: ${OMNARA_AGENTS_STATE_VALUES.join(', ')}. ${AGENTS_USAGE_LINE}`,
        };
      }
      parsed.state = value as OmnaraAgentsState;
    } else if (param.flag === '--name') {
      if (!isValidAgentsName(value)) {
        return {
          ok: false,
          message: `Invalid --name glob. Pass one single-token case-insensitive unquoted glob (up to ${AGENTS_NAME_MAX_CHARS} chars; * matches zero or more, ? matches one, \\ escapes; no spaces, quotes, or control characters); malformed values are not echoed. ${AGENTS_USAGE_LINE}`,
        };
      }
      parsed.name = value;
    } else if (param.flag === '--cursor') {
      if (!isValidAgentsCursor(value)) {
        return {
          ok: false,
          message: `Invalid --cursor value. Pass the opaque next_cursor printed by /omnara agents as one single unquoted token (up to ${AGENTS_CURSOR_MAX_CHARS} chars, no spaces, quotes, or control characters); malformed values are not echoed. ${AGENTS_USAGE_LINE}`,
        };
      }
      parsed.cursor = value;
    }
  }
  return { ok: true, args: parsed };
}

export function buildAgentsListQuery(args: AgentsCommandArgs): {
  limit: number;
  include_subagents: boolean;
  include_archived: boolean;
  activity_state?: OmnaraAgentsState;
  name?: string;
  cursor?: string;
} {
  return {
    limit: COMMAND_AGENTS_LIMIT,
    include_subagents: args.subagents,
    include_archived: args.archived || args.state === 'archived',
    ...(args.state !== undefined ? { activity_state: args.state } : {}),
    ...(args.name !== undefined ? { name: args.name } : {}),
    ...(args.cursor !== undefined ? { cursor: args.cursor } : {}),
  };
}

export function formatAgentsNextPageHint(args: AgentsCommandArgs, nextCursor: string): string {
  const parts = ['/omnara', 'agents'];
  if (args.subagents) parts.push('--subagents');
  if (args.archived) parts.push('--archived');
  if (args.state !== undefined) parts.push('--state', args.state);
  if (args.name !== undefined) parts.push('--name', args.name);
  parts.push('--cursor', nextCursor);
  return parts.join(' ');
}

const COMMAND_INTERACTIONS_LIMIT = 50;
const INTERACTIONS_SUMMARY_MAX_CHARS = 200;

export const OMNARA_INTERACTIONS_STATE_VALUES = ['open', 'resolved', 'canceled'] as const;
export type OmnaraInteractionsState = (typeof OMNARA_INTERACTIONS_STATE_VALUES)[number];
export const OMNARA_INTERACTIONS_DEFAULT_STATE: OmnaraInteractionsState = 'open';

export const OMNARA_INTERACTIONS_USAGE =
  'interactions [agentId] [--state <open|resolved|canceled>] [--cursor <c>]';
export const OMNARA_INTERACTIONS_FLAGS_USAGE = '--state <open|resolved|canceled> --cursor <c>';

export const OMNARA_INTERACTIONS_PARAMS = [
  {
    flag: '--state',
    takesValue: true,
    valueKind: 'enum',
    values: OMNARA_INTERACTIONS_STATE_VALUES,
    description: 'filter interactions by state (default: open)',
  },
  {
    flag: '--cursor',
    takesValue: true,
    valueKind: 'cursor',
    description: 'opaque next_cursor from a previous result',
  },
] as const;

export const OMNARA_INTERACTIONS_COMMAND = {
  subcommand: 'interactions',
  usage: OMNARA_INTERACTIONS_USAGE,
  flagsUsage: OMNARA_INTERACTIONS_FLAGS_USAGE,
  params: OMNARA_INTERACTIONS_PARAMS,
} as const;

const INTERACTIONS_USAGE_LINE = `Usage: /omnara ${OMNARA_INTERACTIONS_USAGE}.`;
const INTERACTIONS_VALUE_TOKENS_HINT =
  'Values must be separate tokens (--state open, not --state=open).';

export interface InteractionsCommandArgs {
  agentId?: string;
  state: OmnaraInteractionsState;
  cursor?: string;
}

export type ParseInteractionsArgsResult =
  | { ok: true; args: InteractionsCommandArgs }
  | { ok: false; message: string };

function interactionsUsageError(reason: string): string {
  return `${reason} ${INTERACTIONS_USAGE_LINE} ${INTERACTIONS_VALUE_TOKENS_HINT}`;
}

export function parseInteractionsArgs(
  args: readonly string[],
): ParseInteractionsArgsResult {
  let agentId: string | undefined;
  let state: OmnaraInteractionsState = OMNARA_INTERACTIONS_DEFAULT_STATE;
  let seenState = false;
  let seenCursor = false;
  let cursor: string | undefined;
  let index = 0;
  const first = args[0];
  if (first !== undefined && !first.startsWith('-')) {
    if (!COMMAND_AGENT_ID_PATTERN.test(first)) {
      return {
        ok: false,
        message: `Invalid agentId format. Pass an agent ID like agt_... shown by /omnara agents or omnara_list_agents; malformed values are not echoed. ${INTERACTIONS_USAGE_LINE}`,
      };
    }
    agentId = first;
    index = 1;
  }
  for (; index < args.length; index += 1) {
    const token = args[index] ?? '';
    if (token === '--state') {
      if (seenState) {
        return {
          ok: false,
          message: `Duplicate /omnara interactions flag --state; pass each flag at most once. ${INTERACTIONS_USAGE_LINE}`,
        };
      }
      seenState = true;
      const value = args[index + 1];
      if (value === undefined || value.startsWith('--')) {
        return {
          ok: false,
          message: `Missing value for --state. Pass --state <open|resolved|canceled> after /omnara interactions; ${INTERACTIONS_VALUE_TOKENS_HINT} ${INTERACTIONS_USAGE_LINE}`,
        };
      }
      index += 1;
      if (!(OMNARA_INTERACTIONS_STATE_VALUES as readonly string[]).includes(value)) {
        return {
          ok: false,
          message: `Invalid --state value. Allowed values: ${OMNARA_INTERACTIONS_STATE_VALUES.join(', ')}. ${INTERACTIONS_USAGE_LINE}`,
        };
      }
      state = value as OmnaraInteractionsState;
      continue;
    }
    if (token === '--cursor') {
      if (seenCursor) {
        return {
          ok: false,
          message: `Duplicate /omnara interactions flag --cursor; pass each flag at most once. ${INTERACTIONS_USAGE_LINE}`,
        };
      }
      seenCursor = true;
      const value = args[index + 1];
      if (value === undefined || value.startsWith('--')) {
        return {
          ok: false,
          message: `Missing value for --cursor. Pass --cursor <c> after /omnara interactions; ${INTERACTIONS_VALUE_TOKENS_HINT} ${INTERACTIONS_USAGE_LINE}`,
        };
      }
      index += 1;
      if (!isValidAgentsCursor(value) || redactSecrets(value) !== value) {
        return {
          ok: false,
          message: `Invalid --cursor value. Pass the opaque next_cursor printed by /omnara interactions as one single unquoted token (up to ${AGENTS_CURSOR_MAX_CHARS} chars, no spaces, quotes, or control characters, and not -- prefixed); malformed values are not echoed. ${INTERACTIONS_USAGE_LINE}`,
        };
      }
      cursor = value;
      continue;
    }
    if (token.startsWith('-')) {
      return { ok: false, message: interactionsUsageError('Unknown /omnara interactions flag.') };
    }
    return { ok: false, message: interactionsUsageError('Unexpected argument.') };
  }
  if (agentId === undefined && state !== OMNARA_INTERACTIONS_DEFAULT_STATE) {
    return {
      ok: false,
      message: `--state ${state} needs an agentId: the project interactions endpoint has no state filter and returns open interactions only. Pass an agent ID like /omnara interactions agt_... --state ${state}. ${INTERACTIONS_USAGE_LINE}`,
    };
  }
  return {
    ok: true,
    args: {
      ...(agentId !== undefined ? { agentId } : {}),
      state,
      ...(cursor !== undefined ? { cursor } : {}),
    },
  };
}

export function buildAgentInteractionsQuery(args: InteractionsCommandArgs): {
  state: OmnaraInteractionsState;
  include_subagents: true;
  limit: number;
  cursor?: string;
} {
  return {
    state: args.state,
    include_subagents: true,
    limit: COMMAND_INTERACTIONS_LIMIT,
    ...(args.cursor !== undefined ? { cursor: args.cursor } : {}),
  };
}

export function buildProjectInteractionsQuery(args: InteractionsCommandArgs): {
  limit: number;
  cursor?: string;
} {
  return {
    limit: COMMAND_INTERACTIONS_LIMIT,
    ...(args.cursor !== undefined ? { cursor: args.cursor } : {}),
  };
}

export function formatInteractionsNextPageHint(
  args: InteractionsCommandArgs,
  nextCursor: string,
): string {
  const parts = ['/omnara', 'interactions'];
  if (args.agentId !== undefined) parts.push(args.agentId);
  parts.push('--state', args.state, '--cursor', nextCursor);
  return parts.join(' ');
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function summarizeInteraction(raw: unknown): string {
  const item = isObjectRecord(raw) ? raw : {};
  const request = isObjectRecord(item.request) ? item.request : {};
  const title = typeof request.title === 'string' ? request.title : '';
  const questions = Array.isArray(request.questions) ? request.questions : [];
  const firstQuestion = questions.find(isObjectRecord);
  const prompt =
    firstQuestion !== undefined && typeof firstQuestion.prompt === 'string'
      ? firstQuestion.prompt
      : '';
  const toolName = typeof item.tool_name === 'string' ? item.tool_name : '';
  const kind = typeof item.interaction_kind === 'string' ? item.interaction_kind : '';
  let rawSummary = '';
  if (kind === 'question') {
    rawSummary = prompt.length > 0 ? prompt : title;
  } else if (toolName.length > 0) {
    rawSummary = title.length > 0 ? `${title} (tool: ${toolName})` : `tool: ${toolName}`;
  } else {
    rawSummary = title.length > 0 ? title : prompt;
  }
  if (rawSummary.trim().length === 0) return '';
  const single = redactSecrets(rawSummary)
    .replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/gu, ' ')
    .trim();
  if (single.length === 0) return '';
  if (single.length <= INTERACTIONS_SUMMARY_MAX_CHARS) return single;
  return `${single.slice(0, INTERACTIONS_SUMMARY_MAX_CHARS - 3)}...`;
}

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

const SCOPE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u;

function parseUseArgs(
  args: readonly string[],
):
  | { ok: true; kind: 'clear' }
  | { ok: true; kind: 'set'; projectId: string; orgId?: string }
  | { ok: false; message: string } {
  if (args.length === 0) {
    return { ok: false, message: 'Pass /omnara use <projectId> [orgId], or /omnara use clear.' };
  }
  if (args[0]?.toLowerCase() === 'clear') {
    if (args.length === 1) return { ok: true, kind: 'clear' };
    return { ok: false, message: 'The /omnara use clear command takes no arguments.' };
  }
  if (args.length > 2) {
    return {
      ok: false,
      message: 'Too many arguments. Pass /omnara use <projectId> [orgId], or /omnara use clear.',
    };
  }
  const projectId = args[0] ?? '';
  const orgId = args[1];
  if (!SCOPE_ID_PATTERN.test(projectId)) {
    return {
      ok: false,
      message: 'Invalid projectId. Pass the project ID printed by /omnara projects (never a token).',
    };
  }
  if (orgId !== undefined && !SCOPE_ID_PATTERN.test(orgId)) {
    return {
      ok: false,
      message: 'Invalid orgId. Pass the organization ID printed by /omnara projects (never a token).',
    };
  }
  return {
    ok: true,
    kind: 'set',
    projectId,
    ...(orgId !== undefined ? { orgId } : {}),
  };
}

function activeOrgDefault(
  config: Config,
  sessionOrg: string | undefined,
): string | undefined {
  if (sessionOrg !== undefined && sessionOrg.trim().length > 0) return sessionOrg;
  return readOptionalString(config.defaultOrgId);
}

async function handleProjectsCommand(
  authCtx: Pick<Context, 'credentials'>,
  config: Config,
  service: OmnaraService,
  invocation: CommandInvocation,
): Promise<CommandResult> {
  const client = await service.resolveClient(authCtx);
  const session = service.getSessionScope();
  const visible = await fetchVisibleOrgs(client, invocation.signal);
  const lines: string[] = [];

  if (visible.kind === 'forbidden') {
    const activeOrg = activeOrgDefault(config, session.orgId);
    let activeListing:
      | { projects: VisibleProject[]; hasMore: boolean }
      | { error: string }
      | undefined;
    if (activeOrg !== undefined) {
      if (invocation.signal.aborted) {
        return failure('The /omnara command was aborted.', config);
      }
      try {
        activeListing = await listVisibleProjectsBounded(client, activeOrg, invocation.signal, {
          limit: 100,
          maxPages: 1,
        });
      } catch (error) {
        if (
          invocation.signal.aborted ||
          (error instanceof Error &&
            (error.name === 'AbortError' || error.name === 'TimeoutError'))
        ) {
          return failure('The /omnara command was aborted.', config);
        }
        activeListing = { error: normalizeOmnaraError(error).message };
      }
    }
    const scope = await computeScopeStatus({
      config,
      session,
      ...(activeOrg !== undefined
        ? {
            lookupProjects: async (orgId: string) => {
              if (orgId === activeOrg) {
                return activeListing !== undefined && !('error' in activeListing)
                  ? activeListing
                  : { projects: [], hasMore: false };
              }
              return listVisibleProjectsBounded(client, orgId, invocation.signal, {
                limit: 100,
                maxPages: 1,
              });
            },
          }
        : {}),
    });
    lines.push(
      'Omnara cannot list organizations via /me (HTTP 403; organization API key or restricted principal).',
    );
    lines.push(formatScopeSummary(scope));
    if (scope.orgId !== undefined && activeOrg !== undefined) {
      lines.push(`Projects in ${activeOrg}:`);
      if (activeListing === undefined) {
        lines.push('- (no visible projects)');
      } else if ('error' in activeListing) {
        lines.push(`- (projects unavailable: ${activeListing.error})`);
      } else {
        if (activeListing.projects.length === 0) lines.push('- (no visible projects)');
        for (const project of activeListing.projects) {
          const active =
            scope.projectSource !== 'unset' && project.id === scope.projectId
              ? ` [active project: ${scope.projectSource}]`
              : '';
          lines.push(`- ${project.id} (${project.name})${active}`);
        }
        if (activeListing.hasMore) {
          lines.push('- (more projects available; use omnara_list_projects with a cursor)');
        }
      }
    } else {
      lines.push(
        'No active organization is configured. Set defaultOrgId in cordis.patch.yml, or run /omnara use <projectId> <orgId>; /omnara projects can list projects once an org is active.',
      );
    }
    lines.push('Scope precedence: explicit arg > session > config > sole visible org/project.');
    return success(lines.join('\n'), config);
  }

  const orgs = visible.orgs;
  const listedOrgs = orgs.slice(0, PROJECTS_COMMAND_MAX_ORGS);
  const projectListings = new Map<
    string,
    { projects: VisibleProject[]; hasMore: boolean } | { error: string }
  >();
  for (const org of listedOrgs) {
    if (invocation.signal.aborted) {
      return failure('The /omnara command was aborted.', config);
    }
    try {
      const listed = await listVisibleProjectsBounded(client, org.id, invocation.signal, {
        limit: 100,
        maxPages: 1,
      });
      projectListings.set(org.id, {
        projects: listed.projects,
        hasMore: listed.hasMore,
      });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
      ) {
        return failure('The /omnara command was aborted.', config);
      }
      projectListings.set(org.id, {
        error: normalizeOmnaraError(error).message,
      });
    }
  }
  const scope = await computeScopeStatus({
    config,
    session,
    orgs,
    lookupProjects: async (orgId: string) => {
      const entry = projectListings.get(orgId);
      if (entry !== undefined && !('error' in entry)) return entry;
      return listVisibleProjectsBounded(client, orgId, invocation.signal, {
        limit: 100,
        maxPages: 1,
      });
    },
  });
  lines.push(formatScopeSummary(scope));
  if (orgs.length === 0) {
    lines.push('Visible organizations: none.');
    lines.push(
      'Pass orgId, set defaultOrgId in cordis.patch.yml, or run /omnara use <projectId> <orgId>.',
    );
    return success(lines.join('\n'), config);
  }
  lines.push(`Visible organizations (${orgs.length}):`);
  for (const org of listedOrgs) {
    const activeOrg =
      scope.orgSource !== 'unset' && org.id === scope.orgId
        ? ` [active org: ${scope.orgSource}]`
        : '';
    lines.push(`- ${org.id} (${org.name})${activeOrg}`);
    const listing = projectListings.get(org.id);
    if (listing === undefined) continue;
    if ('error' in listing) {
      lines.push(`  - (projects unavailable: ${listing.error})`);
      continue;
    }
    if (listing.projects.length === 0) lines.push('  - (no visible projects)');
    for (const project of listing.projects) {
      const activeProject =
        scope.projectSource !== 'unset' &&
        org.id === scope.orgId &&
        project.id === scope.projectId
          ? ` [active project: ${scope.projectSource}]`
          : '';
      lines.push(`  - ${project.id} (${project.name})${activeProject}`);
    }
    if (listing.hasMore) {
      lines.push('  - (more projects available; use omnara_list_projects with a cursor)');
    }
  }
  if (orgs.length > listedOrgs.length) {
    lines.push(
      `- (${orgs.length - listedOrgs.length} more organizations not queried to stay bounded)`,
    );
  }
  lines.push('Scope precedence: explicit arg > session > config > sole visible org/project.');
  return success(lines.join('\n'), config);
}

async function handleUseCommand(
  authCtx: Pick<Context, 'credentials'>,
  config: Config,
  service: OmnaraService,
  invocation: CommandInvocation,
  args: readonly string[],
): Promise<CommandResult> {
  const parsed = parseUseArgs(args);
  if (!parsed.ok) return failure(parsed.message, config);
  if (parsed.kind === 'clear') {
    service.clearSessionScope();
    return success(
      'Cleared in-memory Omnara organization/project scope defaults for this host session. Persistent defaults remain in cordis.patch.yml; tools fall back to config defaults or sole visible org/project auto-selection.',
      config,
    );
  }

  const client = await service.resolveClient(authCtx);
  const session = service.getSessionScope();
  const explicitOrg = parsed.orgId;
  const activeOrg = activeOrgDefault(config, session.orgId);
  let orgId: string | undefined = explicitOrg ?? activeOrg;
  let visibleOrgs: VisibleOrg[] | undefined;
  let validatedProject = false;
  let successScanNote = '';

  if (orgId === undefined) {
    const visible = await fetchVisibleOrgs(client, invocation.signal);
    if (visible.kind === 'forbidden') {
      return failure(
        'No Omnara organization ID is active and this credential cannot discover organizations via /me (HTTP 403; for example an organization API key). Pass the org explicitly: /omnara use <projectId> <orgId>, or set defaultOrgId in cordis.patch.yml; /omnara projects lists projects for an active organization.',
        config,
      );
    }
    visibleOrgs = visible.orgs;
    if (visibleOrgs.length === 0) {
      return failure(
        'No Omnara organization is visible to this credential; scope unchanged. Pass /omnara use <projectId> <orgId>, or set defaultOrgId in cordis.patch.yml.',
        config,
      );
    }
    if (visibleOrgs.length === 1 && visibleOrgs[0] !== undefined) {
      orgId = visibleOrgs[0].id;
    } else {
      const scan = visibleOrgs.slice(0, USE_SCOPE_MAX_ORG_SCAN);
      const scanResults: Array<{
        org: VisibleOrg;
        listed?: { projects: VisibleProject[]; hasMore: boolean };
        error?: string;
      }> = [];
      for (const org of scan) {
        if (invocation.signal.aborted) {
          return failure('The /omnara command was aborted; active scope unchanged.', config);
        }
        try {
          const listed = await listVisibleProjectsBounded(client, org.id, invocation.signal);
          scanResults.push({ org, listed });
        } catch (error) {
          if (
            invocation.signal.aborted ||
            (error instanceof Error &&
              (error.name === 'AbortError' || error.name === 'TimeoutError'))
          ) {
            return failure('The /omnara command was aborted; active scope unchanged.', config);
          }
          scanResults.push({ org, error: normalizeOmnaraError(error).message });
        }
      }
      const matches = scanResults.filter((result) =>
        result.listed?.projects.some((project) => project.id === parsed.projectId),
      );
      const failed = scanResults.filter((result) => result.error !== undefined);
      const truncated = scanResults.filter(
        (result) =>
          result.listed?.hasMore === true &&
          !result.listed.projects.some((project) => project.id === parsed.projectId),
      );
      const caveats: string[] = [];
      if (failed.length > 0) {
        caveats.push(
          `Organization project listing failed for: ${failed.map((result) => result.org.id).join(', ')}.`,
        );
      }
      if (truncated.length > 0) {
        caveats.push(
          `Bounded project scan truncated for: ${truncated
            .map(
              (result) =>
                `${result.org.id} (not found within the first ${result.listed?.projects.length ?? 0} projects scanned)`,
            )
            .join(', ')}.`,
        );
      }
      if (visibleOrgs.length > scan.length) {
        caveats.push(
          `Only the first ${scan.length} of ${visibleOrgs.length} organizations were checked to stay bounded.`,
        );
      }
      const caveatText = caveats.length > 0 ? ` ${caveats.join(' ')}` : '';
      if (matches.length === 1 && matches[0] !== undefined) {
        orgId = matches[0].org.id;
        validatedProject = true;
        successScanNote = caveatText.trim();
      } else if (matches.length > 1) {
        const listedMatches = matches
          .map((result) => `${result.org.id} (${result.org.name})`)
          .join(', ');
        return failure(
          `Project ${parsed.projectId} is visible in multiple organizations; pass the org ID: /omnara use ${parsed.projectId} <orgId>. Matching organizations: ${listedMatches}.${caveatText} Scope unchanged.`,
          config,
        );
      } else {
        const scanState = truncated.length > 0 || failed.length > 0 ? ' was not found in any checked organization within the bounded scan.' : ' is not visible in any checked organization.';
        return failure(
          `Project ${parsed.projectId}${scanState}${caveatText} Pass the org ID explicitly: /omnara use <projectId> <orgId>, or list projects with /omnara projects. Scope unchanged.`,
          config,
        );
      }
    }
  }

  if (orgId === undefined) {
    return failure('Could not resolve an Omnara organization; scope unchanged.', config);
  }
  if (invocation.signal.aborted) {
    return failure('The /omnara command was aborted; active scope unchanged.', config);
  }

  if (!validatedProject) {
    if (visibleOrgs === undefined) {
      const visible = await fetchVisibleOrgs(client, invocation.signal);
      if (visible.kind === 'ok') {
        visibleOrgs = visible.orgs;
      }
    }
    if (
      visibleOrgs !== undefined &&
      !visibleOrgs.some((org) => org.id === orgId)
    ) {
      return failure(
        `Organization ${orgId} is not visible to the current Omnara credential. Run /omnara projects to list visible organizations; scope unchanged.`,
        config,
      );
    }
    const listed = await listVisibleProjectsBounded(client, orgId, invocation.signal);
    if (!listed.projects.some((project) => project.id === parsed.projectId)) {
      if (listed.hasMore) {
        return failure(
          `Project ${parsed.projectId} was not found within the first ${listed.projects.length} projects scanned in organization ${orgId} (bounded scan truncated; scope unchanged). Set defaultProjectId in cordis.patch.yml or pass projectId/orgId directly to tools.`,
          config,
        );
      }
      return failure(
        `Project ${parsed.projectId} is not visible in organization ${orgId} (validated live against Omnara; scope unchanged). Use /omnara projects to list visible projects.`,
        config,
      );
    }
  }
  if (invocation.signal.aborted) {
    return failure('The /omnara command was aborted; active scope unchanged.', config);
  }

  service.setSessionScope({ orgId, projectId: parsed.projectId });
  const successNote =
    successScanNote.length > 0 ? `\nNote: ${successScanNote}` : '';
  return success(
    `Active Omnara scope saved for this host session: org ${orgId}, project ${parsed.projectId} (source: session).\nPersists across turns until /omnara logout, /omnara use clear, or plugin dispose; the sole persistent config file remains $DSH_HOME/profiles/<name>/cordis.patch.yml.${successNote}`,
    config,
  );
}

function parseArchiveArgs(
  args: readonly string[],
): { ok: true; agentId: string } | { ok: false; message: string } {
  if (args.length !== 1) {
    return { ok: false, message: 'Pass exactly one agentId: /omnara archive <agentId>.' };
  }
  const candidate = args[0] ?? '';
  if (!COMMAND_AGENT_ID_PATTERN.test(candidate)) {
    return {
      ok: false,
      message:
        'Invalid agentId format. Pass an agent ID like agt_... shown by /omnara agents or omnara_list_agents; malformed values are not echoed.',
    };
  }
  return { ok: true, agentId: candidate };
}

async function handleAgentsCommand(
  authCtx: Pick<Context, 'credentials'>,
  config: Config,
  service: OmnaraService,
  invocation: CommandInvocation,
  args: readonly string[],
): Promise<CommandResult> {
  const parsed = parseAgentsArgs(args);
  if (!parsed.ok) return failure(parsed.message, config);
  if (invocation.signal.aborted) {
    return failure('The /omnara command was aborted.', config);
  }
  const options = parsed.args;
  const hasFilterFlags =
    options.subagents ||
    options.archived ||
    options.state !== undefined ||
    options.name !== undefined ||
    options.cursor !== undefined;
  try {
    const client = await service.resolveClient(authCtx);
    const scope = await resolveScope(
      client,
      config,
      {},
      invocation.signal,
      service.getSessionScope(),
    );
    if (invocation.signal.aborted) {
      return failure('The /omnara command was aborted.', config);
    }
    const response = await omnaraSdk.listAgents({
      client,
      path: { orgID: scope.orgId, projectID: scope.projectId },
      query: buildAgentsListQuery(options),
      signal: invocation.signal,
    });
    const rawItems = Array.isArray(response.data.data) ? response.data.data : [];
    const requestedState = options.state;
    const includeArchivedRows = options.archived || options.state === 'archived';
    const matchingRows = rawItems.filter((item) => {
      if (item === null || typeof item !== 'object') return false;
      const agent = item as {
        parent_agent_id?: unknown;
        state?: unknown;
        activity?: { state?: unknown };
      };
      if (!options.subagents && agent.parent_agent_id !== undefined) return false;
      if (!includeArchivedRows && agent.state === 'archived') return false;
      if (requestedState !== undefined) {
        const rowActivityState =
          typeof agent.activity?.state === 'string' ? agent.activity.state : undefined;
        if (rowActivityState !== undefined && rowActivityState !== requestedState) return false;
        if (requestedState !== 'archived' && !options.archived && agent.state === 'archived') return false;
      }
      return true;
    });
    const shown = matchingRows.slice(0, COMMAND_AGENTS_LIMIT);
    const rawNextCursor =
      typeof response.data.next_cursor === 'string' && response.data.next_cursor.length > 0
        ? response.data.next_cursor
        : null;
    const nextCursor = rawNextCursor !== null ? redactSecrets(rawNextCursor) : null;
    const nextCursorRedacted = rawNextCursor !== null && nextCursor !== rawNextCursor;
    const nextCursorUsable =
      rawNextCursor !== null && !nextCursorRedacted && isValidAgentsCursor(rawNextCursor);
    const hasMore = nextCursor !== null || matchingRows.length > shown.length;
    const lines = [
      `Omnara agents in project ${redactSecrets(scope.projectId)} (${shown.length}):`,
    ];
    if (hasMore) {
      if (nextCursor !== null && nextCursorRedacted) {
        lines.push(
          `More agents available (showing ${shown.length} max ${COMMAND_AGENTS_LIMIT}); the next_cursor was redacted and cannot be reused; use omnara_list_agents for the next page.`,
        );
      } else if (nextCursor !== null && !nextCursorUsable) {
        lines.push(
          `More agents available (showing ${shown.length} max ${COMMAND_AGENTS_LIMIT}); the next_cursor is invalid or unusable and cannot be reused; use omnara_list_agents for the next page.`,
        );
      } else if (nextCursor !== null) {
        lines.push(
          `More agents available (showing ${shown.length} max ${COMMAND_AGENTS_LIMIT}); next page: ${formatAgentsNextPageHint(options, nextCursor)}`,
        );
      } else {
        lines.push(
          `More agents available (truncated to ${shown.length}); pass --cursor <cursor> or use omnara_list_agents with a cursor for more.`,
        );
      }
    }
    if (shown.length === 0) {
      lines.push(
        hasFilterFlags
          ? 'No matching agents found.'
          : 'No top-level non-archived agents found.',
      );
    }
    for (const item of shown) {
      const agent = item as {
        id?: unknown;
        name?: unknown;
        state?: unknown;
        activity?: { state?: unknown; open_interactions?: { question_count?: unknown; permission_request_count?: unknown } };
      };
      const id = redactSecrets(typeof agent.id === 'string' ? agent.id : '');
      const name = redactSecrets(typeof agent.name === 'string' && agent.name.length > 0 ? agent.name : '(unnamed)');
      const activityState = redactSecrets(
        typeof agent.activity?.state === 'string' ? agent.activity.state : 'unknown',
      );
      const questionCount =
        typeof agent.activity?.open_interactions?.question_count === 'number'
          ? agent.activity.open_interactions.question_count
          : 0;
      const permissionCount =
        typeof agent.activity?.open_interactions?.permission_request_count === 'number'
          ? agent.activity.open_interactions.permission_request_count
          : 0;
      const openTotal = Math.max(0, questionCount) + Math.max(0, permissionCount);
      lines.push(
        `- ${id} ${name} [${activityState}] open interactions: ${openTotal} (${Math.max(0, questionCount)} question(s), ${Math.max(0, permissionCount)} permission request(s))`,
      );
    }
    return success(lines.join('\n'), config);
  } catch (error) {
    if (
      invocation.signal.aborted ||
      (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
    ) {
      return failure('The /omnara command was aborted.', config);
    }
    throw error;
  }
}

async function handleArchiveCommand(
  authCtx: Pick<Context, 'credentials'>,
  config: Config,
  service: OmnaraService,
  invocation: CommandInvocation,
  args: readonly string[],
): Promise<CommandResult> {
  const parsed = parseArchiveArgs(args);
  if (!parsed.ok) return failure(parsed.message, config);
  if (invocation.signal.aborted) {
    return failure('The /omnara command was aborted.', config);
  }
  try {
    const client = await service.resolveClient(authCtx);
    const scope = await resolveScope(
      client,
      config,
      {},
      invocation.signal,
      service.getSessionScope(),
    );
    if (invocation.signal.aborted) {
      return failure('The /omnara command was aborted.', config);
    }
    const response = await omnaraSdk.archiveAgent({
      client,
      path: { orgID: scope.orgId, projectID: scope.projectId, agentID: parsed.agentId },
      signal: invocation.signal,
    });
    const agent = response.data.agent;
    const name = redactSecrets(
      typeof agent.name === 'string' && agent.name.length > 0 ? agent.name : '(unnamed)',
    );
    const id = redactSecrets(typeof agent.id === 'string' ? agent.id : parsed.agentId);
    const state = redactSecrets(typeof agent.state === 'string' ? agent.state : 'archived');
    const archivedAt =
      typeof agent.archived_at === 'string' && agent.archived_at.length > 0
        ? `, archivedAt: ${redactSecrets(agent.archived_at)}`
        : '';
    return success(
      `Agent ${name} (${id}) is archived in project ${redactSecrets(scope.projectId)} (state: ${state}${archivedAt}); archive is idempotent and repeat calls are a no-op.`,
      config,
    );
  } catch (error) {
    if (
      invocation.signal.aborted ||
      (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
    ) {
      return failure('The /omnara command was aborted.', config);
    }
    const normalized = normalizeOmnaraError(error);
    const status = (normalized as Error & { status?: unknown }).status;
    if (status === 404) {
      return failure(
        `Agent ${parsed.agentId} was not found in the active project (HTTP 404); nothing was changed. Check the ID with /omnara agents or omnara_list_agents.`,
        config,
      );
    }
    throw error;
  }
}

function formatWatches(watches: readonly WatchSummary[]): string {
  if (watches.length === 0) {
    return 'Omnara watches (0):\nNo Omnara watches are known on this host. Start one with omnara_watch_agent action "start".';
  }
  const active = watches.filter((watch) => watch.active);
  const retained = watches.filter(
    (watch) => !watch.active && watch.connectionState === 'stopped',
  );
  const errored = watches.filter(
    (watch) => !watch.active && watch.connectionState !== 'stopped',
  );
  const erroredSuffix = errored.length > 0 ? `, ${errored.length} errored` : '';
  const lines = [
    `Omnara watches (${active.length} active, ${retained.length} retained${erroredSuffix}):`,
  ];
  const renderWatchLine = (
    watch: WatchSummary,
    label: 'active' | 'retained' | 'errored',
  ): string => {
    const parts = [
      watch.agentId,
      label,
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
    return `- ${parts.join(', ')}`;
  };
  if (active.length > 0) {
    lines.push('Active:');
    for (const watch of active) lines.push(renderWatchLine(watch, 'active'));
  }
  if (retained.length > 0) {
    lines.push('Retained snapshots (no open stream or auto-wake):');
    for (const watch of retained) lines.push(renderWatchLine(watch, 'retained'));
  }
  if (errored.length > 0) {
    lines.push('Errored watches (no open stream; last stream errored):');
    for (const watch of errored) lines.push(renderWatchLine(watch, 'errored'));
  }
  return lines.join('\n');
}

interface UnwatchCommandArgs {
  agentId: string;
  forget: boolean;
}

type ParseUnwatchArgsResult =
  | { ok: true; args: UnwatchCommandArgs }
  | { ok: false; message: string };

function parseUnwatchArgs(args: readonly string[]): ParseUnwatchArgsResult {
  let agentId: string | undefined;
  let forget = false;
  for (const token of args) {
    if (token === '--forget') {
      if (forget) {
        return {
          ok: false,
          message:
            'Duplicate --forget flag; pass it at most once. Usage: /omnara unwatch <agentId> [--forget].',
        };
      }
      forget = true;
      continue;
    }
    if (token.startsWith('-')) {
      return {
        ok: false,
        message:
          'Unknown /omnara unwatch flag. Pass one agentId and optional --forget. Usage: /omnara unwatch <agentId> [--forget].',
      };
    }
    if (agentId !== undefined) {
      return {
        ok: false,
        message:
          'Pass exactly one agentId. Usage: /omnara unwatch <agentId>. Unwatch stops only the host-side SSE watch / auto-wake; agent execution on Omnara continues unaffected.',
      };
    }
    agentId = token;
  }
  if (agentId === undefined) {
    return {
      ok: false,
      message:
        'Pass exactly one agentId. Usage: /omnara unwatch <agentId>. Unwatch stops only the host-side SSE watch / auto-wake; agent execution on Omnara continues unaffected.',
    };
  }
  if (!COMMAND_AGENT_ID_PATTERN.test(agentId)) {
    return {
      ok: false,
      message:
        'Invalid agentId format. Pass an agent ID like agt_... shown by /omnara agents or omnara_list_agents; malformed values are not echoed. Usage: /omnara unwatch <agentId>.',
    };
  }
  return { ok: true, args: { agentId, forget } };
}

function handleUnwatchCommand(
  config: Config,
  service: OmnaraService,
  invocation: CommandInvocation,
  args: readonly string[],
): CommandResult {
  const parsed = parseUnwatchArgs(args);
  if (!parsed.ok) return failure(parsed.message, config);
  if (invocation.signal.aborted) {
    return failure('The /omnara command was aborted; no watch state was changed.', config);
  }
  const { agentId: rawAgentId, forget } = parsed.args;
  const result = service.stopWatch(rawAgentId);
  const agentId = redactSecrets(rawAgentId);
  if (!forget) {
    if (result.watchStopped || result.wakeDisarmed) {
      const lead = result.watchStopped
        ? result.wakeDisarmed
          ? `Stopped the host-side SSE watch and disarmed the auto-wake for ${agentId}.`
          : `Stopped the host-side SSE watch for ${agentId} (auto-wake disarmed if armed).`
        : `Disarmed the orphan host-side auto-wake for ${agentId} (no active watch).`;
      return success(
        `${lead}\nThis stops only the host-side SSE watch / auto-wake; agent execution on Omnara continues unaffected. No server-side watch unsubscribe or agent cancel is sent.`,
        config,
      );
    }
    return success(
      `No active host-side watch for ${agentId}.\nNothing was stopped; no active host-side SSE watch or auto-wake exists (retained stopped snapshots are local only). No server-side watch unsubscribe or agent cancel is sent; agent execution on Omnara continues unaffected.`,
      config,
    );
  }
  const retainedForgotten = service.forgetRetainedWatch(rawAgentId);
  if (result.watchStopped || result.wakeDisarmed) {
    const lead = result.watchStopped
      ? result.wakeDisarmed
        ? `Stopped the host-side SSE watch and disarmed the auto-wake for ${agentId}.`
        : `Stopped the host-side SSE watch for ${agentId} (auto-wake disarmed if armed).`
      : `Disarmed the orphan host-side auto-wake for ${agentId} (no active watch).`;
    const retainedLine = retainedForgotten
      ? `Removed the local retained cursor/buffer snapshot for ${agentId}; server history is untouched. A future implicit-baseline watch starts from the latest saved event.`
      : `No local retained snapshot existed for ${agentId}; server history is untouched.`;
    return success(
      `${lead}\n${retainedLine}\nThis stops only the host-side SSE watch / auto-wake; agent execution on Omnara continues unaffected. No server-side watch unsubscribe or agent cancel is sent.`,
      config,
    );
  }
  if (retainedForgotten) {
    return success(
      `Removed the local retained cursor/buffer snapshot for ${agentId} (no active host-side watch or auto-wake existed); server history is untouched. A future implicit-baseline watch starts from the latest saved event; agent execution on Omnara continues unaffected. No server-side watch unsubscribe or agent cancel is sent.`,
      config,
    );
  }
  return success(
    `No active host-side watch and no local retained snapshot for ${agentId}.\nNothing was stopped or removed; no active host-side SSE watch, auto-wake, or retained snapshot exists; server history is untouched. No server-side watch unsubscribe or agent cancel is sent; agent execution on Omnara continues unaffected.`,
    config,
  );
}

function parseWatchesArgs(
  args: readonly string[],
): { ok: true; prune: boolean } | { ok: false; message: string } {
  const usage = 'Usage: /omnara watches [--prune].';
  if (args.length === 0) return { ok: true, prune: false };
  let prune = false;
  for (const token of args) {
    if (token === '--prune') {
      if (prune) {
        return {
          ok: false,
          message: `Duplicate --prune flag; pass it at most once. ${usage}`,
        };
      }
      prune = true;
      continue;
    }
    if (token.startsWith('-')) {
      return { ok: false, message: `Unknown /omnara watches flag. ${usage}` };
    }
    return { ok: false, message: `Unexpected argument. ${usage}` };
  }
  return { ok: true, prune };
}

function handleWatchesCommand(
  config: Config,
  service: OmnaraService,
  args: readonly string[],
): CommandResult {
  const parsed = parseWatchesArgs(args);
  if (!parsed.ok) return failure(parsed.message, config);
  if (!parsed.prune) return success(formatWatches(service.listWatches()), config);
  const pruned = service.pruneRetainedWatches();
  return success(
    pruned === 0
      ? 'No retained snapshots to prune.'
      : `Pruned ${pruned} retained snapshots (active and errored watches unchanged; server history untouched).`,
    config,
  );
}

async function handleInteractionsCommand(
  authCtx: Pick<Context, 'credentials'>,
  config: Config,
  service: OmnaraService,
  invocation: CommandInvocation,
  args: readonly string[],
): Promise<CommandResult> {
  const parsed = parseInteractionsArgs(args);
  if (!parsed.ok) return failure(parsed.message, config);
  if (invocation.signal.aborted) {
    return failure('The /omnara command was aborted.', config);
  }
  const options = parsed.args;
  try {
    const client = await service.resolveClient(authCtx);
    const scope = await resolveScope(
      client,
      config,
      {},
      invocation.signal,
      service.getSessionScope(),
    );
    if (invocation.signal.aborted) {
      return failure('The /omnara command was aborted.', config);
    }
    const response =
      options.agentId !== undefined
        ? await omnaraSdk.listAgentInteractions({
            client,
            path: { orgID: scope.orgId, projectID: scope.projectId, agentID: options.agentId },
            query: buildAgentInteractionsQuery(options),
            signal: invocation.signal,
          })
        : await omnaraSdk.listProjectInteractions({
            client,
            path: { orgID: scope.orgId, projectID: scope.projectId },
            query: buildProjectInteractionsQuery(options),
            signal: invocation.signal,
          });
    if (invocation.signal.aborted) {
      return failure('The /omnara command was aborted.', config);
    }
    const rawItems = Array.isArray(response.data.data) ? response.data.data : [];
    const matchingRows = rawItems.filter((item) => {
      if (!isObjectRecord(item)) return false;
      return item.state === options.state;
    });
    const shown = matchingRows.slice(0, COMMAND_INTERACTIONS_LIMIT);
    const rawNextCursor =
      typeof response.data.next_cursor === 'string' && response.data.next_cursor.length > 0
        ? response.data.next_cursor
        : null;
    const nextCursor = rawNextCursor !== null ? redactSecrets(rawNextCursor) : null;
    const nextCursorRedacted = rawNextCursor !== null && nextCursor !== rawNextCursor;
    const nextCursorUsable =
      rawNextCursor !== null && !nextCursorRedacted && isValidAgentsCursor(rawNextCursor);
    const hasMore = nextCursor !== null || matchingRows.length > shown.length;
    const scopeLine =
      options.agentId !== undefined
        ? `Omnara interactions in project ${redactSecrets(scope.projectId)} for agent ${redactSecrets(options.agentId)} (include_subagents: true) [state: ${options.state}] (${shown.length}):`
        : `Omnara interactions in project ${redactSecrets(scope.projectId)} [state: ${options.state}] (${shown.length}):`;
    const lines = [scopeLine];
    const zeroShown = shown.length === 0;
    if (hasMore) {
      if (nextCursor !== null && nextCursorRedacted) {
        lines.push(
          zeroShown
            ? 'More interactions may be available on later pages; the next_cursor was redacted and cannot be reused; use omnara_interactions with a cursor for the next page.'
            : `More interactions available (showing ${shown.length} max ${COMMAND_INTERACTIONS_LIMIT}); the next_cursor was redacted and cannot be reused; use omnara_interactions with a cursor for the next page.`,
        );
      } else if (nextCursor !== null && !nextCursorUsable) {
        lines.push(
          zeroShown
            ? 'More interactions may be available on later pages; the next_cursor is invalid or unusable and cannot be reused; use omnara_interactions with a cursor for the next page.'
            : `More interactions available (showing ${shown.length} max ${COMMAND_INTERACTIONS_LIMIT}); the next_cursor is invalid or unusable and cannot be reused; use omnara_interactions with a cursor for the next page.`,
        );
      } else if (nextCursor !== null) {
        lines.push(
          zeroShown
            ? `More interactions available on later pages; next page: ${formatInteractionsNextPageHint(options, nextCursor)}`
            : `More interactions available (showing ${shown.length} max ${COMMAND_INTERACTIONS_LIMIT}); next page: ${formatInteractionsNextPageHint(options, nextCursor)}`,
        );
      } else {
        lines.push(
          zeroShown
            ? 'More interactions may be available on later pages; pass --cursor <cursor> or use omnara_interactions with a cursor for more.'
            : `More interactions available (truncated to ${shown.length}); pass --cursor <cursor> or use omnara_interactions with a cursor for more.`,
        );
      }
    }
    if (shown.length === 0) {
      if (hasMore) {
        lines.push(
          nextCursorUsable
            ? `No ${options.state} interactions on this page; more pages remain — continue with the next page hint above.`
            : `No ${options.state} interactions on this page; more pages may remain — see the cursor note above.`,
        );
      } else {
        lines.push(`No ${options.state} interactions found.`);
      }
    }
    for (const item of shown) {
      if (!isObjectRecord(item)) continue;
      const id = redactSecrets(typeof item.id === 'string' && item.id.length > 0 ? item.id : '(unknown)');
      const agentId = redactSecrets(
        typeof item.agent_id === 'string' && item.agent_id.length > 0 ? item.agent_id : '(unknown)',
      );
      const state = redactSecrets(
        typeof item.state === 'string' && item.state.length > 0 ? item.state : options.state,
      );
      const kind = redactSecrets(
        typeof item.interaction_kind === 'string' && item.interaction_kind.length > 0
          ? item.interaction_kind
          : 'unknown',
      );
      const summary = summarizeInteraction(item);
      lines.push(
        `- ${id} agent ${agentId} [${state}] ${kind}${summary.length > 0 ? `: ${summary}` : ''}`,
      );
    }
    return success(lines.join('\n'), config);
  } catch (error) {
    if (
      invocation.signal.aborted ||
      (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
    ) {
      return failure('The /omnara command was aborted.', config);
    }
    throw error;
  }
}

const OMNARA_HELP_FOOTER_LINES = [
  'English-only in v0.9.0; plain text, no ANSI.',
  'Scope: explicit arg > /omnara use session > config > sole visible org/project.',
  'A standalone omnara CLI login is not read by dsh-omnara (ctx.credentials).',
] as const;

function agentsParamSpecs(): OmnaraSubcommandParamSpec[] {
  return OMNARA_AGENTS_PARAMS.map((param) => {
    const base: OmnaraSubcommandParamSpec = {
      kind: 'flag',
      name: param.flag,
      type: param.valueKind === 'none' ? 'boolean' : param.valueKind,
      takesValue: param.takesValue,
      required: false,
      description: param.description,
    };
    if (!param.takesValue) {
      return {
        ...base,
        ...(param.flag === '--subagents' || param.flag === '--archived'
          ? { defaultValue: false }
          : {}),
      };
    }
    return {
      ...base,
      placeholder: agentsFlagPlaceholder(param.flag),
      ...('values' in param ? { values: param.values } : {}),
    };
  });
}

function interactionsParamSpecs(): OmnaraSubcommandParamSpec[] {
  return OMNARA_INTERACTIONS_PARAMS.map((param) => {
    const base: OmnaraSubcommandParamSpec = {
      kind: 'flag',
      name: param.flag,
      type: param.valueKind,
      takesValue: param.takesValue,
      required: false,
      description: param.description,
    };
    if (param.flag === '--state') {
      return {
        ...base,
        placeholder: `<${OMNARA_INTERACTIONS_STATE_VALUES.join('|')}>`,
        values: OMNARA_INTERACTIONS_STATE_VALUES,
        defaultValue: OMNARA_INTERACTIONS_DEFAULT_STATE,
      };
    }
    return { ...base, placeholder: '<c>' };
  });
}

function omnaraParamSignature(param: OmnaraSubcommandParamSpec): string {
  if (param.kind === 'positional') {
    return param.required ? `<${param.name}>` : `[${param.name}]`;
  }
  if (!param.takesValue) return param.name;
  return `${param.name} ${param.placeholder ?? '<value>'}`;
}

function omnaraNoteLines(note: string | undefined): string[] {
  if (note === undefined) return [];
  return note
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** Render the phone-friendly plain-text `/omnara` help from registry specs. */
export function renderOmnaraHelp(
  specs: readonly OmnaraSubcommandSpec[] = OMNARA_SUBCOMMANDS,
): string {
  const lines = ['Usage: /omnara <subcommand>', 'Subcommands:'];
  for (const spec of specs) {
    lines.push(`• /omnara ${spec.usage}`);
    lines.push(`  ${spec.summary}`);
    const noteLines = omnaraNoteLines(spec.note);
    for (const line of noteLines) lines.push(`  ${line}`);
  }
  lines.push(...OMNARA_HELP_FOOTER_LINES);
  return lines.join('\n');
}

/** Render the detailed `/omnara help <command>` block for one registry spec. */
export function renderOmnaraSubcommandHelp(spec: OmnaraSubcommandSpec): string {
  const lines = [
    `Usage: /omnara ${spec.usage}`,
    `Command: /omnara ${spec.name}`,
    spec.summary,
  ];
  if (spec.params.length === 0) {
    lines.push('Params: none');
  } else {
    lines.push('Params:');
    for (const param of spec.params) {
      lines.push(`- ${omnaraParamSignature(param)}`);
      const kind = param.kind === 'positional' ? 'positional' : 'flag';
      const valueMode = param.takesValue ? 'takes value' : 'no value';
      const defaultSuffix =
        param.defaultValue !== undefined ? `, default: ${String(param.defaultValue)}` : '';
      lines.push(
        `  ${kind}, ${param.type}, ${valueMode}, ${param.required ? 'required' : 'optional'}${defaultSuffix}`,
      );
      if (param.values !== undefined) lines.push(`  allowed: ${param.values.join(', ')}`);
      lines.push(`  ${param.description}`);
    }
  }
  const noteLines = omnaraNoteLines(spec.note);
  if (noteLines.length > 0) {
    lines.push('Note:');
    for (const line of noteLines) lines.push(`  ${line}`);
  }
  lines.push('English-only in v0.9.0; plain text, no ANSI.');
  return lines.join('\n');
}

function handleHelpCommand(config: Config, args: readonly string[]): CommandResult {
  if (args.length === 0) return success(OMNARA_COMMAND_USAGE, config);
  if (args.length > 1) {
    const lines = ['Pass at most one subcommand to /omnara help.', 'Valid subcommands:'];
    for (const spec of OMNARA_SUBCOMMANDS) lines.push(`- ${spec.name}`);
    lines.push('Usage: /omnara help [command]');
    return failure(lines.join('\n'), config);
  }
  const requested = (args[0] ?? '').toLowerCase();
  const spec = OMNARA_SUBCOMMANDS.find((candidate) => candidate.name === requested);
  if (spec === undefined) {
    const lines = ['Unknown /omnara help topic.', 'Valid subcommands:'];
    for (const candidate of OMNARA_SUBCOMMANDS) lines.push(`- ${candidate.name}`);
    lines.push('Usage: /omnara help [command]');
    return failure(lines.join('\n'), config);
  }
  return success(renderOmnaraSubcommandHelp(spec), config);
}

export const OMNARA_SUBCOMMANDS: readonly OmnaraSubcommandSpec[] = [
  {
    name: 'help',
    usage: 'help [command]',
    summary: 'Show help or subcommand details.',
    params: [
      {
        kind: 'positional',
        name: 'command',
        type: 'subcommand',
        takesValue: true,
        required: false,
        description: 'subcommand name to show detailed help for',
      },
    ],
    note: 'Zero model tokens, zero network, zero fs/timers.',
    handler: ({ config, args }) => handleHelpCommand(config, args),
  },
  {
    name: 'status',
    usage: 'status',
    summary: 'Show Omnara credential, sign-in status, active scope, and pending logins.',
    params: [],
    note: 'Zero model tokens.',
    handler: async ({ authCtx, config, service, invocation }) => {
      const status = await service.checkStatus(authCtx, invocation.signal);
      return success(formatAuthStatusText(status), config);
    },
  },
  {
    name: 'login',
    usage: 'login',
    summary: 'Start device-code sign-in; finish with /omnara poll.',
    params: [],
    note: [
      'Approvals disabled (ask auto-denied; ask-destructive allows login):',
      'use /omnara login → approve in browser → /omnara poll',
      'fallback: OMNARA_TOKEN in dsh creds.',
    ].join('\n'),
    handler: async ({ authCtx, config, service, invocation }) => {
      const started = await service.startLogin(authCtx, invocation.signal);
      return success(formatLoginStartText(started), config);
    },
  },
  {
    name: 'poll',
    usage: 'poll [loginSessionId]',
    summary: 'Check pending login; auto-selects sole pending session.',
    params: [
      {
        kind: 'positional',
        name: 'loginSessionId',
        type: 'session',
        takesValue: true,
        required: false,
        description: 'opaque loginSessionId printed by /omnara login; omit to pick the only pending session',
      },
    ],
    note: 'Never guesses.',
    handler: (context) =>
      handlePollCommand(
        context.authCtx,
        context.config,
        context.service,
        context.invocation,
        context.args,
      ),
  },
  {
    name: 'projects',
    usage: 'projects',
    summary: 'List visible orgs/projects and active scope.',
    params: [],
    note: 'Auth required; read-only.',
    handler: async ({ authCtx, config, service, invocation, args }) => {
      if (args.length > 0) {
        return failure('The /omnara projects command takes no arguments.', config);
      }
      return await handleProjectsCommand(authCtx, config, service, invocation);
    },
  },
  {
    name: 'use',
    usage: 'use <projectId> [orgId] | use clear',
    summary: 'Validate and save an in-memory session scope.',
    params: [
      {
        kind: 'positional',
        name: 'projectId',
        type: 'id',
        takesValue: true,
        required: true,
        description: 'project ID shown by /omnara projects, or clear to reset the session default',
      },
      {
        kind: 'positional',
        name: 'orgId',
        type: 'id',
        takesValue: true,
        required: false,
        description: 'organization ID shown by /omnara projects (optional when unambiguous)',
      },
    ],
    note: [
      'Pass either /omnara use <projectId> [orgId] or /omnara use clear.',
      'Saved in-memory session default until clear/logout/dispose.',
      'Sole persistent config file: $DSH_HOME/profiles/<name>/cordis.patch.yml.',
    ].join('\n'),
    handler: (context) =>
      handleUseCommand(
        context.authCtx,
        context.config,
        context.service,
        context.invocation,
        context.args,
      ),
  },
  {
    name: 'agents',
    usage: 'agents [--subagents] [--archived] [--state <enum>] [--name <glob>] [--cursor <c>]',
    summary: 'List agents in active scope.',
    params: agentsParamSpecs(),
    note: [
      'Defaults: top-level, non-archived, limit 50.',
      '--state archived includes archived rows even without --archived;',
      'sends include_archived: true with activity_state=archived.',
      '--name <glob>: single-token case-insensitive glob, unquoted;',
      '* zero or more, ? one, \\ escapes.',
      'values are separate tokens (--state idle, not --state=idle).',
      'Any flag order; duplicates/unknown/trailing rejected; no network call.',
      'Continue: /omnara agents --cursor <nextCursor>; active flags carried.',
      'Redacted or invalid/unusable next_cursor: non-copyable note points to',
      'omnara_list_agents, not an unusable command.',
      '--cursor takes one opaque token (no spaces, quotes, control chars); not -- prefixed.',
    ].join('\n'),
    handler: (context) =>
      handleAgentsCommand(
        context.authCtx,
        context.config,
        context.service,
        context.invocation,
        context.args,
      ),
  },
  {
    name: 'archive',
    usage: 'archive <agentId>',
    summary: 'Archive one agent server-side.',
    params: [
      {
        kind: 'positional',
        name: 'agentId',
        type: 'id',
        takesValue: true,
        required: true,
        description: 'one agent ID like agt_... (malformed values are never echoed)',
      },
    ],
    note: [
      'Server-side archive (idempotent; one-way, no unarchive).',
      'omnara_archive_agent asks by default; allowArchiveWithoutAsk: true',
      '(ask-destructive only; dsh-web Configure page toggle) allows archive alone;',
      'memory delete and token revoke still ask.',
      'No approvals: archive/delete permissionMode: allow-all.',
      'Prefer enabling approvals; allow-all in cordis.patch.yml',
      'is a temporary workaround only — revert it right after archive/delete.',
    ].join('\n'),
    handler: (context) =>
      handleArchiveCommand(
        context.authCtx,
        context.config,
        context.service,
        context.invocation,
        context.args,
      ),
  },
  {
    name: 'interactions',
    usage: 'interactions [agentId] [--state <open|resolved|canceled>] [--cursor <c>]',
    summary: 'List interactions; project scope open-only.',
    params: [
      {
        kind: 'positional',
        name: 'agentId',
        type: 'id',
        takesValue: true,
        required: false,
        description: 'agent ID like agt_... for agent scope; omit for open project scope',
      },
      ...interactionsParamSpecs(),
    ],
    note: [
      '--state defaults to open; --state open, not --state=open.',
      'The project interactions endpoint has no state filter and returns open interactions only.',
      'resolved/canceled are agent-scope only; rejected pre-network.',
      'Invalid flags are rejected without a network call.',
      'Agent scope sends include_subagents: true; client-side filters; limit 50.',
    ].join('\n'),
    handler: (context) =>
      handleInteractionsCommand(
        context.authCtx,
        context.config,
        context.service,
        context.invocation,
        context.args,
      ),
  },
  {
    name: 'watches',
    usage: 'watches [--prune]',
    summary: 'List watch states or prune local retained snapshots.',
    params: [
      {
        kind: 'flag',
        name: '--prune',
        type: 'boolean',
        takesValue: false,
        required: false,
        description:
          'prune local retained only; active and errored watches untouched; server history untouched',
      },
    ],
    note: [
      'Start: omnara_watch_agent(action: "start");',
      '/omnara watches/unwatch host-side only; retained: no stream/auto-wake; errored: last error.',
      '--prune: local retained only; active/errored and server history untouched.',
    ].join('\n'),
    handler: (context) => handleWatchesCommand(context.config, context.service, context.args),
  },
  {
    name: 'unwatch',
    usage: 'unwatch <agentId> [--forget]',
    summary: 'Stop watch/auto-wake; --forget drops local retained snapshot.',
    params: [
      {
        kind: 'positional',
        name: 'agentId',
        type: 'id',
        takesValue: true,
        required: true,
        description: 'one agent ID like agt_... (malformed values are never echoed)',
      },
      {
        kind: 'flag',
        name: '--forget',
        type: 'boolean',
        takesValue: false,
        required: false,
        description:
          'stop only: local retained cursor/buffer only; server history untouched; starts from latest',
      },
    ],
    note: [
      'host-side SSE watch / auto-wake only; agent execution on Omnara continues unaffected.',
      'It never cancels the agent; no server-side unsubscribe or cancel is sent.',
      'Watches start via omnara_watch_agent(action: "start").',
      'When the watch and wake were both armed it prints:',
      '"Stopped the host-side SSE watch and disarmed the auto-wake for <agentId>."',
      'With nothing active it prints "No active host-side watch for <agentId>."',
      '--forget: local retained cursor/buffer; server history untouched; starts from latest event.'
    ].join('\n'),
    handler: (context) =>
      handleUnwatchCommand(context.config, context.service, context.invocation, context.args),
  },
  {
    name: 'logout',
    usage: 'logout',
    summary: 'Remove host credential; clear pending login/session scope.',
    params: [],
    note: 'dashboard/API revocation remains manual.',
    handler: async ({ authCtx, config, service, invocation }) => {
      const loggedOut = await service.logout(authCtx, invocation.signal);
      return success(formatLogoutText(loggedOut), config);
    },
  },
];

export const OMNARA_COMMAND_USAGE = renderOmnaraHelp(OMNARA_SUBCOMMANDS);

const COMMAND_DESCRIPTION =
  'Show help, inspect Omnara status and active scope, start or poll login, list projects, use/clear session scope, list agents, archive an agent, list interactions, list host-side watches, stop host-side SSE watch/auto-wake (never cancels agents), or logout.';

const COMMAND_INPUT_HINT = OMNARA_SUBCOMMANDS.map((spec) => spec.usage).join(' | ');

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
    const spec = OMNARA_SUBCOMMANDS.find((candidate) => candidate.name === subcommand);
    if (spec === undefined) {
      const names = OMNARA_SUBCOMMANDS.map((candidate) => candidate.name).join(', ');
      return failure(
        `Unknown /omnara subcommand.\nValid subcommands: ${names}\nRun /omnara help for usage or /omnara help <command> for details.`,
        config,
      );
    }
    return await spec.handler({ authCtx, config, service, invocation, args });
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
