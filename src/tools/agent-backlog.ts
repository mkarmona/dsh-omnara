import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { redactSecrets } from '../redact.js';
import {
  MUTATION_TIMEOUT_MS,
  OmnaraInvalidArgumentError,
  assertNotAborted,
  nextCursorOf,
  normalizeToolError,
  nullableStringSchema,
  paginationQuery,
  parseCursor,
  parsePageLimit,
  redactDeep,
  renderTextBlock,
  resolveScope,
  validateScopeArgs,
} from '../tool-helpers.js';
import type { RenderBlock } from '../tool-helpers.js';
import { jsonByteLength, sliceCharsSafe } from '../event-projection.js';
import { presentersFor } from '../presentation.js';
import type { DeliveryMode, InputState } from './agent-mappers.js';

const BACKLOG_ACTIONS = ['list', 'move', 'promote', 'demote', 'cancel'] as const;
const MUTATION_ACTIONS = ['move', 'promote', 'demote', 'cancel'] as const;
const MOVE_POSITIONS = ['front', 'back', 'before', 'after'] as const;
const BACKLOG_INPUT_KINDS = ['content', 'control', 'interaction_response', 'config_change'] as const;
export const MAX_BACKLOG_INPUT_TEXT_CHARS = 512;

export type BacklogAction = (typeof BACKLOG_ACTIONS)[number];
export type BacklogMutationAction = (typeof MUTATION_ACTIONS)[number];
export type MovePosition = (typeof MOVE_POSITIONS)[number];

export interface BacklogInputSummary {
  id: string;
  state: InputState;
  deliveryMode: DeliveryMode;
  inputKind: (typeof BACKLOG_INPUT_KINDS)[number];
  queuedAt: string;
  scheduledFor?: string;
  text?: string;
}

export type BacklogResult =
  | {
      action: 'list';
      orgId: string;
      projectId: string;
      agentId: string;
      inputs: BacklogInputSummary[];
      nextCursor: string | null;
      truncated: boolean;
    }
  | {
      action: BacklogMutationAction;
      orgId: string;
      projectId: string;
      agentId: string;
      inputId: string;
      ok: boolean;
      position?: MovePosition;
      anchorInputId?: string;
      cancelOpenInteractions?: boolean;
    };

function invalid(message: string): OmnaraInvalidArgumentError {
  return new OmnaraInvalidArgumentError(message);
}

function requireNonBlank(value: unknown, label: string): string {
  if (typeof value !== 'string') throw invalid(`${label} must be a non-empty string.`);
  const trimmed = value.trim();
  if (trimmed.length === 0) throw invalid(`${label} must not be empty or whitespace.`);
  return value;
}

function parseAction(action: unknown): BacklogAction {
  if (typeof action === 'string' && (BACKLOG_ACTIONS as readonly string[]).includes(action)) {
    return action as BacklogAction;
  }
  throw invalid('action must be one of list, move, promote, demote, or cancel.');
}

function parsePosition(position: unknown): MovePosition {
  if (typeof position === 'string' && (MOVE_POSITIONS as readonly string[]).includes(position)) {
    return position as MovePosition;
  }
  throw invalid('position must be one of front, back, before, or after when action is move.');
}

function parseCancelOpenInteractions(value: unknown): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw invalid('cancelOpenInteractions must be a boolean.');
  }
  return value;
}

function rejectDefined(args: unknown, fields: readonly string[], action: string): void {
  if (typeof args !== 'object' || args === null) return;
  for (const field of fields) {
    if ((args as Record<string, unknown>)[field] !== undefined) {
      const target = action.includes(',') ? `actions "${action}"` : `action "${action}"`;
      throw invalid(`${field} is only supported with ${target}.`);
    }
  }
}

function extractText(
  blocks: unknown,
  maxChars: number,
): string | undefined {
  if (!Array.isArray(blocks)) return undefined;
  const parts: string[] = [];
  for (const block of blocks) {
    if (block === null || typeof block !== 'object') continue;
    const record = block as { type?: unknown; text?: unknown };
    if (record.type !== 'text' || typeof record.text !== 'string') continue;
    parts.push(record.text);
  }
  if (parts.length === 0) return undefined;
  const safe = redactSecrets(parts.join('\n'));
  if (safe.length === 0) return undefined;
  return safe.length <= maxChars
    ? safe
    : `${sliceCharsSafe(safe, Math.max(0, maxChars - 1))}…`;
}

export function mapBacklogInput(
  raw: unknown,
  maxTextChars: number = MAX_BACKLOG_INPUT_TEXT_CHARS,
): BacklogInputSummary | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== 'string' || record.id.trim().length === 0) return undefined;
  const state =
    typeof record.state === 'string' && record.state.length > 0
      ? (redactSecrets(record.state) as InputState)
      : 'received';
  const deliveryMode =
    typeof record.delivery_mode === 'string' && record.delivery_mode.length > 0
      ? (redactSecrets(record.delivery_mode) as DeliveryMode)
      : 'queued';
  const inputKind =
    typeof record.input_kind === 'string' &&
    (BACKLOG_INPUT_KINDS as readonly string[]).includes(record.input_kind)
      ? (record.input_kind as (typeof BACKLOG_INPUT_KINDS)[number])
      : 'content';
  const queuedAt =
    typeof record.queued_at === 'string' ? redactSecrets(record.queued_at) : '';
  const text = extractText(record.content_blocks, maxTextChars);
  return {
    id: redactSecrets(record.id),
    state,
    deliveryMode,
    inputKind,
    queuedAt,
    ...(typeof record.scheduled_for === 'string'
      ? { scheduledFor: redactSecrets(record.scheduled_for) }
      : {}),
    ...(text !== undefined ? { text } : {}),
  };
}

function capBacklogList(
  result: Extract<BacklogResult, { action: 'list' }>,
  maxBytes: number,
): Extract<BacklogResult, { action: 'list' }> {
  if (jsonByteLength(result) <= maxBytes) return result;
  const inputs = [...result.inputs];
  let truncated = true;
  while (inputs.length > 0 && jsonByteLength({ ...result, inputs, truncated }) > maxBytes) {
    inputs.pop();
  }
  const capped = { ...result, inputs, truncated };
  return jsonByteLength(capped) <= maxBytes ? capped : { ...capped, inputs: [] };
}

function renderBacklog(value: BacklogResult, maxChars: number): RenderBlock[] {
  if (value.action === 'list') {
    const lines = [
      `Queued backlog inputs for agent ${value.agentId} (${value.inputs.length}) in project ${value.projectId}:`,
    ];
    if (value.inputs.length === 0) lines.push('No queued backlog inputs.');
    for (const input of value.inputs) {
      const scheduled =
        input.scheduledFor !== undefined ? `, scheduled for ${input.scheduledFor}` : '';
      const text = input.text !== undefined ? ` — ${input.text}` : '';
      lines.push(
        `- ${input.id} — ${input.state}, ${input.deliveryMode}, ${input.inputKind}, queued ${input.queuedAt}${scheduled}${text}`,
      );
    }
    if (value.truncated) lines.push('Output truncated by response bounds or additional pages.');
    if (value.nextCursor !== null) {
      lines.push(
        `More results: call omnara_agent_backlog with cursor ${value.nextCursor} (nextCursor).`,
      );
    }
    return renderTextBlock(lines.join('\n'), maxChars);
  }
  const outcome = value.ok ? 'ok' : 'rejected';
  if (value.action === 'move') {
    const anchor =
      value.anchorInputId !== undefined ? ` relative to ${value.anchorInputId}` : '';
    return renderTextBlock(
      `Moved queued input ${value.inputId} for agent ${value.agentId} to ${value.position ?? 'back'}${anchor} (${outcome}).`,
      maxChars,
    );
  }
  if (value.action === 'promote') {
    const canceled =
      value.cancelOpenInteractions === true ? ' and canceled open interactions' : '';
    return renderTextBlock(
      `Promoted queued input ${value.inputId} for agent ${value.agentId} to steering${canceled} (${outcome}).`,
      maxChars,
    );
  }
  if (value.action === 'demote') {
    return renderTextBlock(
      `Demoted steering input ${value.inputId} for agent ${value.agentId} to queued (${outcome}).`,
      maxChars,
    );
  }
  return renderTextBlock(
    `Canceled queued input ${value.inputId} for agent ${value.agentId} (${outcome}).`,
    maxChars,
  );
}

function backlogInputSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      id: { type: 'string', required: true },
      state: {
        type: 'string',
        enum: ['scheduled', 'received', 'resolved', 'canceled'],
        required: true,
      },
      deliveryMode: {
        type: 'string',
        enum: ['queued', 'steering', 'immediate'],
        required: true,
      },
      inputKind: { type: 'string', enum: [...BACKLOG_INPUT_KINDS], required: true },
      queuedAt: { type: 'string', required: true },
      scheduledFor: { type: 'string' },
      text: { type: 'string' },
    },
  } as const;
}

/** Register the omnara_agent_backlog tool and return its disposer. */
export function registerAgentBacklogTool(
  ctx: Context,
  config: Config,
  service: OmnaraService,
): () => void {
  const backlogTool = defineTool({
    name: 'omnara_agent_backlog',
    ...presentersFor('omnara_agent_backlog', config.maxRenderTextChars),
    description:
      'Inspect or reorder an Omnara agent\x27s queued backlog: list queued inputs, move one queued input, promote a queued input to steering, demote a steering input back to queued, or cancel one queued input. Returns the affected queued input identifiers and whether the server accepted the change.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: [...BACKLOG_ACTIONS],
        description:
          'list lists queued backlog inputs; move reorders one queued input (requires inputId and position); promote promotes a queued input to steering (requires inputId); demote demotes a steering input to queued (requires inputId); cancel cancels one queued backlog input (requires inputId).',
      },
      orgId: {
        type: 'string',
        description:
          'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...). Overrides the /omnara use session default and defaultProjectId; find one with omnara_list_projects.',
      },
      agentId: {
        type: 'string',
        required: true,
        description: 'Agent ID (agt_...) whose queued backlog inputs to list or mutate.',
      },
      inputId: {
        type: 'string',
        description:
          'Queued backlog input ID (ain_...); required for move, promote, demote, and cancel.',
      },
      position: {
        type: 'string',
        enum: [...MOVE_POSITIONS],
        description:
          'Target position for action move: front, back, before, or after. before and after require anchorInputId; front and back forbid it.',
      },
      anchorInputId: {
        type: 'string',
        description:
          'Anchor backlog input ID (ain_...) used by move before/after; required for before and after and forbidden for front and back.',
      },
      cancelOpenInteractions: {
        type: 'boolean',
        description:
          'promote only: when true, atomically cancels open interactions tied to the current turn\x27s unfinished tool calls as the queued input becomes steering.',
      },
      cursor: {
        type: 'string',
        description: 'Opaque cursor from a previous nextCursor.',
      },
      limit: {
        type: 'integer',
        description: '1-100, default 50.',
      },
    },
    timeoutMs: MUTATION_TIMEOUT_MS,
    isConcurrencySafe: (args) =>
      typeof args === 'object' &&
      args !== null &&
      (args as { action?: unknown }).action === 'list',
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              action: { type: 'string', const: 'list', required: true },
              orgId: { type: 'string', required: true },
              projectId: { type: 'string', required: true },
              agentId: { type: 'string', required: true },
              inputs: { type: 'array', items: backlogInputSchema(), required: true },
              nextCursor: { ...nullableStringSchema(), required: true },
              truncated: { type: 'boolean', required: true },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              action: { type: 'string', enum: [...MUTATION_ACTIONS], required: true },
              orgId: { type: 'string', required: true },
              projectId: { type: 'string', required: true },
              agentId: { type: 'string', required: true },
              inputId: { type: 'string', required: true },
              ok: { type: 'boolean', required: true },
              position: { type: 'string', enum: [...MOVE_POSITIONS] },
              anchorInputId: { type: 'string' },
              cancelOpenInteractions: { type: 'boolean' },
            },
          },
        ],
      },
      render(_args, value) {
        return renderBacklog(value as BacklogResult, config.maxRenderTextChars);
      },
    },
    async execute(args, exec) {
      try {
        assertNotAborted(exec.signal);
        validateScopeArgs(args);
        const action = parseAction(args.action);
        const agentId = requireNonBlank(args.agentId, 'agentId');
        const signal = exec.signal !== undefined ? { signal: exec.signal } : {};

        if (action === 'list') {
          rejectDefined(
            args,
            ['inputId'],
            'move, promote, demote, or cancel',
          );
          rejectDefined(args, ['position', 'anchorInputId'], 'move');
          rejectDefined(args, ['cancelOpenInteractions'], 'promote');
          const cursor = parseCursor(args.cursor);
          const limit = parsePageLimit(args.limit);
          const client = await service.resolveClient(ctx);
          const { orgId, projectId } = await resolveScope(
            client,
            config,
            args,
            exec.signal,
            service.getSessionScope(),
          );
          const response = await omnaraSdk.listQueuedBacklogInputs({
            client,
            path: { orgID: orgId, projectID: projectId, agentID: agentId },
            query: paginationQuery(cursor, limit),
            ...signal,
          });
          const maxText = Math.min(config.maxEventTextBytes, MAX_BACKLOG_INPUT_TEXT_CHARS);
          const mapped = (Array.isArray(response.data.data) ? response.data.data : [])
            .map((item) => mapBacklogInput(item, maxText))
            .filter((item): item is BacklogInputSummary => item !== undefined);
          const nextCursor = nextCursorOf(response.data.next_cursor);
          const result: Extract<BacklogResult, { action: 'list' }> = {
            action: 'list',
            orgId: redactSecrets(orgId),
            projectId: redactSecrets(projectId),
            agentId: redactSecrets(agentId),
            inputs: mapped,
            nextCursor,
            truncated: nextCursor !== null,
          };
          return redactDeep(capBacklogList(result, config.maxResponseBytes));
        }

        const inputId = requireNonBlank(args.inputId, 'inputId');

        if (action === 'move') {
          rejectDefined(args, ['cancelOpenInteractions'], 'promote');
          rejectDefined(args, ['cursor', 'limit'], 'list');
          const position = parsePosition(args.position);
          const rawAnchor = args.anchorInputId;
          let anchorInputId: string | undefined;
          if (position === 'before' || position === 'after') {
            if (rawAnchor === undefined) {
              throw invalid('anchorInputId is required when move position is before or after.');
            }
            anchorInputId = requireNonBlank(rawAnchor, 'anchorInputId');
          } else if (rawAnchor !== undefined) {
            throw invalid('anchorInputId is only valid when move position is before or after.');
          }
          const client = await service.resolveClient(ctx);
          const { orgId, projectId } = await resolveScope(
            client,
            config,
            args,
            exec.signal,
            service.getSessionScope(),
          );
          const response = await omnaraSdk.moveQueuedBacklogInput({
            client,
            path: { orgID: orgId, projectID: projectId, agentID: agentId, inputID: inputId },
            body: {
              position,
              ...(anchorInputId !== undefined ? { anchor_input_id: anchorInputId } : {}),
            },
            ...signal,
          });
          const result: BacklogResult = {
            action: 'move',
            orgId: redactSecrets(orgId),
            projectId: redactSecrets(projectId),
            agentId: redactSecrets(agentId),
            inputId: redactSecrets(inputId),
            ok: response.data.ok === true,
            position,
            ...(anchorInputId !== undefined ? { anchorInputId: redactSecrets(anchorInputId) } : {}),
          };
          return redactDeep(result);
        }

        if (action === 'promote') {
          rejectDefined(args, ['position', 'anchorInputId'], 'move');
          rejectDefined(args, ['cursor', 'limit'], 'list');
          const cancelOpenInteractions = parseCancelOpenInteractions(args.cancelOpenInteractions);
          const client = await service.resolveClient(ctx);
          const { orgId, projectId } = await resolveScope(
            client,
            config,
            args,
            exec.signal,
            service.getSessionScope(),
          );
          const response = await omnaraSdk.promoteQueuedInputToSteering({
            client,
            path: { orgID: orgId, projectID: projectId, agentID: agentId, inputID: inputId },
            ...(cancelOpenInteractions !== undefined
              ? { body: { cancel_open_interactions: cancelOpenInteractions } }
              : {}),
            ...signal,
          });
          const result: BacklogResult = {
            action: 'promote',
            orgId: redactSecrets(orgId),
            projectId: redactSecrets(projectId),
            agentId: redactSecrets(agentId),
            inputId: redactSecrets(inputId),
            ok: response.data.ok === true,
            ...(cancelOpenInteractions !== undefined ? { cancelOpenInteractions } : {}),
          };
          return redactDeep(result);
        }

        rejectDefined(args, ['position', 'anchorInputId'], 'move');
        rejectDefined(args, ['cancelOpenInteractions'], 'promote');
        rejectDefined(args, ['cursor', 'limit'], 'list');
        const client = await service.resolveClient(ctx);
        const { orgId, projectId } = await resolveScope(
          client,
          config,
          args,
          exec.signal,
          service.getSessionScope(),
        );
        const path = { orgID: orgId, projectID: projectId, agentID: agentId, inputID: inputId };
        const response =
          action === 'demote'
            ? await omnaraSdk.demoteSteeringInputToQueued({ client, path, ...signal })
            : await omnaraSdk.cancelQueuedBacklogInput({ client, path, ...signal });
        const result: BacklogResult = {
          action,
          orgId: redactSecrets(orgId),
          projectId: redactSecrets(projectId),
          agentId: redactSecrets(agentId),
          inputId: redactSecrets(inputId),
          ok: response.data.ok === true,
        };
        return redactDeep(result);
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw normalizeToolError(error);
      }
    },
  });

  return ctx.tools.register(backlogTool);
}
