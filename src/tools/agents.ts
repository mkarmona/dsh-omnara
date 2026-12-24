import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { redactSecrets } from '../redact.js';
import {
  MUTATION_TIMEOUT_MS,
  READ_TIMEOUT_MS,
  OmnaraInvalidArgumentError,
  assertNotAborted,
  nullableStringSchema,
  normalizeToolError,
  parseCursor,
  parsePageLimit,
  redactDeep,
  renderTextBlock,
  resolveIdempotencyKey,
  resolveOrgId,
  resolveProjectId,
} from '../tool-helpers.js';
import type { RenderBlock } from '../tool-helpers.js';

type AgentState = 'active' | 'archived';
type ActivityState = 'running' | 'idle' | 'waiting_on_interaction' | 'archived';
type InputState = 'scheduled' | 'received' | 'resolved' | 'canceled';
type DeliveryMode = 'queued' | 'steering' | 'immediate';

interface AgentSummary {
  id: string;
  name: string;
  state: AgentState;
  activityState?: ActivityState;
  lastActivityAt?: string;
  parentAgentId?: string;
  agentProfileId?: string;
  subagentKey?: string;
  hasSubagents?: boolean;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
}

interface AgentListResult {
  orgId: string;
  projectId: string;
  scope: 'agents' | 'subagents';
  agents: AgentSummary[];
  nextCursor: string | null;
}

interface AgentActivitySummary {
  state?: ActivityState;
  lastActivityAt?: string;
  openQuestions: number;
  openPermissionRequests: number;
  runningProcesses: number;
  workingSubagents: number;
}

interface AgentUsageSummary {
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  effectiveUsd: string;
}

interface GetAgentResult {
  orgId: string;
  projectId: string;
  managed: boolean;
  machineCount: number;
  agentId: string;
  agentName: string;
  agentState: AgentState;
  agentProfileId?: string;
  parentAgentId?: string;
  subagentKey?: string;
  modelProvider?: string;
  modelName?: string;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
  activity: AgentActivitySummary;
  usage?: AgentUsageSummary;
}

interface LaunchAgentResult {
  orgId: string;
  projectId: string;
  agentId: string;
  agentName: string;
  agentState: AgentState;
  agentProfileId?: string;
  createdAt: string;
  updatedAt: string;
  inputId?: string;
  idempotencyKey: string;
  replayed: boolean;
}

interface SendMessageResult {
  orgId: string;
  projectId: string;
  agentId: string;
  inputId: string;
  inputState: InputState;
  deliveryMode: DeliveryMode;
  queuedAt: string;
  idempotencyKey: string;
  replayed: boolean;
}

type CancelAgentResult =
  | {
      orgId: string;
      projectId: string;
      agentId: string;
      target: 'agent';
      runtimeCancelRequested: boolean;
      affected: boolean;
      eventId?: string;
    }
  | {
      orgId: string;
      projectId: string;
      agentId: string;
      target: 'backlog_input';
      inputId: string;
      ok: boolean;
    };

interface ArchiveAgentResult {
  orgId: string;
  projectId: string;
  agentId: string;
  agentName: string;
  agentState: AgentState;
  archivedAt?: string;
}

const ACTIVITY_STATES = ['running', 'idle', 'waiting_on_interaction', 'archived'] as const;
const RESOURCE_SORTS = [
  'name',
  '-name',
  '-updated_at',
  'updated_at',
  '-created_at',
  'created_at',
] as const;
const DELIVERY_MODES = ['queued', 'steering'] as const;

const SUBAGENT_UNSUPPORTED_FILTERS = [
  'name',
  'agentProfileId',
  'includeSubagents',
  'includeArchived',
  'activityState',
  'sort',
] as const;

function nextCursorOf(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return redactSecrets(value);
}

function mapAgentSummary(agent: {
  id: string;
  name: string;
  state: string;
  activity?: { state: string; last_activity_at: string };
  parent_agent_id?: string;
  agent_profile_id?: string;
  subagent_key?: string;
  created_at: string;
  updated_at: string;
  archived_at?: string;
}): AgentSummary {
  return {
    id: redactSecrets(agent.id),
    name: redactSecrets(agent.name),
    state: redactSecrets(agent.state) as AgentState,
    ...(agent.activity !== undefined
      ? {
          activityState: redactSecrets(agent.activity.state) as ActivityState,
          lastActivityAt: redactSecrets(agent.activity.last_activity_at),
        }
      : {}),
    ...(agent.parent_agent_id !== undefined
      ? { parentAgentId: redactSecrets(agent.parent_agent_id) }
      : {}),
    ...(agent.agent_profile_id !== undefined
      ? { agentProfileId: redactSecrets(agent.agent_profile_id) }
      : {}),
    ...(agent.subagent_key !== undefined
      ? { subagentKey: redactSecrets(agent.subagent_key) }
      : {}),
    createdAt: redactSecrets(agent.created_at),
    updatedAt: redactSecrets(agent.updated_at),
    ...(agent.archived_at !== undefined ? { archivedAt: redactSecrets(agent.archived_at) } : {}),
  };
}

function mapSubagentSummary(node: {
  id: string;
  name: string;
  state: string;
  activity?: { state: string; last_activity_at: string };
  parent_agent_id?: string;
  agent_profile_id?: string;
  subagent_key?: string;
  has_subagents: boolean;
  created_at: string;
  updated_at: string;
  archived_at?: string;
}): AgentSummary {
  return {
    id: redactSecrets(node.id),
    name: redactSecrets(node.name),
    state: redactSecrets(node.state) as AgentState,
    ...(node.activity !== undefined
      ? {
          activityState: redactSecrets(node.activity.state) as ActivityState,
          lastActivityAt: redactSecrets(node.activity.last_activity_at),
        }
      : {}),
    ...(node.parent_agent_id !== undefined
      ? { parentAgentId: redactSecrets(node.parent_agent_id) }
      : {}),
    ...(node.agent_profile_id !== undefined
      ? { agentProfileId: redactSecrets(node.agent_profile_id) }
      : {}),
    ...(node.subagent_key !== undefined
      ? { subagentKey: redactSecrets(node.subagent_key) }
      : {}),
    hasSubagents: node.has_subagents,
    createdAt: redactSecrets(node.created_at),
    updatedAt: redactSecrets(node.updated_at),
    ...(node.archived_at !== undefined ? { archivedAt: redactSecrets(node.archived_at) } : {}),
  };
}

function mapAgentActivity(agent: {
  activity?: {
    state?: string;
    last_activity_at?: string;
    open_interactions?: { question_count?: number; permission_request_count?: number };
    running_processes?: { count?: number };
    working_subagents?: { count?: number };
  };
}): AgentActivitySummary {
  const activity = agent.activity;
  return {
    ...(activity?.state !== undefined ? { state: activity.state as ActivityState } : {}),
    ...(activity?.last_activity_at !== undefined
      ? { lastActivityAt: redactSecrets(activity.last_activity_at) }
      : {}),
    openQuestions: activity?.open_interactions?.question_count ?? 0,
    openPermissionRequests: activity?.open_interactions?.permission_request_count ?? 0,
    runningProcesses: activity?.running_processes?.count ?? 0,
    workingSubagents: activity?.working_subagents?.count ?? 0,
  };
}

function moreResultsLine(toolName: string, nextCursor: string): string {
  return `More results: call ${toolName} with cursor ${nextCursor} (nextCursor).`;
}

function renderAgentList(value: AgentListResult, maxChars: number): RenderBlock[] {
  const lines = [
    `Agents (${value.agents.length}) in project ${value.projectId} [${value.scope}]:`,
  ];
  if (value.agents.length === 0) lines.push('No agents found.');
  for (const agent of value.agents) {
    const state = agent.activityState !== undefined ? `${agent.state} / ${agent.activityState}` : agent.state;
    lines.push(`- ${agent.name} (${agent.id}) — ${state}`);
  }
  if (value.nextCursor !== null) {
    lines.push(moreResultsLine('omnara_list_agents', value.nextCursor));
  }
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderGetAgent(value: GetAgentResult, maxChars: number): RenderBlock[] {
  const state =
    value.activity.state !== undefined
      ? `${value.agentState} / ${value.activity.state}`
      : value.agentState;
  const lines = [
    `Agent ${value.agentName} (${value.agentId}) — ${state}`,
    `Project: ${value.projectId}`,
    `Open interactions: ${value.activity.openQuestions} question(s), ${value.activity.openPermissionRequests} permission request(s)`,
    `Running processes: ${value.activity.runningProcesses}; working subagents: ${value.activity.workingSubagents}`,
  ];
  if (value.usage !== undefined) {
    lines.push(
      `Usage: ${value.usage.modelCalls} model calls, ${value.usage.inputTokens} input tokens, ${value.usage.outputTokens} output tokens, $${value.usage.effectiveUsd}`,
    );
  }
  if (value.archivedAt !== undefined) lines.push(`Archived: ${value.archivedAt}`);
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderLaunchAgent(value: LaunchAgentResult, maxChars: number): RenderBlock[] {
  const lines = [
    `${value.replayed ? 'Replayed' : 'Launched'} agent ${value.agentName} (${value.agentId}) in project ${value.projectId}.`,
  ];
  if (value.inputId !== undefined) lines.push(`Initial input: ${value.inputId}`);
  lines.push(`Retry key: ${value.idempotencyKey}`);
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderSendMessage(value: SendMessageResult, maxChars: number): RenderBlock[] {
  const outcome = value.replayed ? 'replayed' : 'accepted';
  return renderTextBlock(
    [
      `Message ${outcome} for agent ${value.agentId}: input ${value.inputId} (${value.inputState}, ${value.deliveryMode}).`,
      `Retry key: ${value.idempotencyKey}`,
    ].join('\n'),
    maxChars,
  );
}

function renderCancelAgent(value: CancelAgentResult, maxChars: number): RenderBlock[] {
  if (value.target === 'backlog_input') {
    return renderTextBlock(
      value.ok
        ? `Queued input ${value.inputId} canceled for agent ${value.agentId}.`
        : `Queued input ${value.inputId} was not canceled for agent ${value.agentId}.`,
      maxChars,
    );
  }
  const lines = [
    `Cancel requested for agent ${value.agentId} (affected: ${String(value.affected)}, runtime cancel requested: ${String(value.runtimeCancelRequested)}).`,
  ];
  if (value.eventId !== undefined) lines.push(`Event: ${value.eventId}`);
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderArchiveAgent(value: ArchiveAgentResult, maxChars: number): RenderBlock[] {
  const lines = [`Archived agent ${value.agentName} (${value.agentId}); state: ${value.agentState}.`];
  if (value.archivedAt !== undefined) lines.push(`Archived at: ${value.archivedAt}`);
  return renderTextBlock(lines.join('\n'), maxChars);
}

/**
 * Register the Batch 2 agent lifecycle tools and return a disposer that
 * unregisters exactly those registrations.
 */
export function registerAgentTools(
  ctx: Context,
  config: Config,
  service: OmnaraService,
): () => void {
  const listAgentsTool = defineTool({
    name: 'omnara_list_agents',
    description:
      'List Omnara agents in a project, or the direct subagents of one agent, with lifecycle and activity summaries. Returns a page of agents and the cursor for the following page.',
    parameters: {
      orgId: {
        type: 'string',
        description:
          'Organization ID (org_...). Overrides defaultOrgId; when omitted, the configured defaultOrgId is used, or the only organization visible to the credential.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...). Overrides defaultProjectId; when omitted, defaultProjectId is used. Use omnara_list_projects to find one.',
      },
      parentAgentId: {
        type: 'string',
        description:
          'List direct subagents of this agent instead of top-level agents. Only cursor and limit may accompany it.',
      },
      cursor: {
        type: 'string',
        description: "Opaque cursor from a previous response's nextCursor. Omit for the first page.",
      },
      limit: {
        type: 'integer',
        description: 'Page size from 1 to 100 (default 50).',
      },
      name: {
        type: 'string',
        description: 'Case-insensitive glob over agent names (* and ? wildcards).',
      },
      agentProfileId: {
        type: 'string',
        description: 'Return only agents launched from this agent profile.',
      },
      includeSubagents: {
        type: 'boolean',
        description: 'Include subagents alongside top-level agents.',
      },
      includeArchived: {
        type: 'boolean',
        description: 'Include archived agents.',
      },
      activityState: {
        type: 'string',
        enum: ACTIVITY_STATES,
        description: 'Return only agents whose current activity state matches.',
      },
      sort: {
        type: 'string',
        enum: RESOURCE_SORTS,
        description: 'Sort order; prefix with - for descending. Defaults to newest first.',
      },
    },
    timeoutMs: READ_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          orgId: { type: 'string', required: true },
          projectId: { type: 'string', required: true },
          scope: { type: 'string', enum: ['agents', 'subagents'], required: true },
          agents: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                name: { type: 'string', required: true },
                state: { type: 'string', enum: ['active', 'archived'], required: true },
                activityState: { type: 'string', enum: ACTIVITY_STATES },
                lastActivityAt: { type: 'string' },
                parentAgentId: { type: 'string' },
                agentProfileId: { type: 'string' },
                subagentKey: { type: 'string' },
                hasSubagents: { type: 'boolean' },
                createdAt: { type: 'string', required: true },
                updatedAt: { type: 'string', required: true },
                archivedAt: { type: 'string' },
              },
            },
          },
          nextCursor: { ...nullableStringSchema(), required: true },
        },
      },
      render(_args, value) {
        return renderAgentList(value as AgentListResult, config.maxRenderTextChars);
      },
    },
    async execute(args, exec) {
      try {
        assertNotAborted(exec.signal);
        const cursor = parseCursor(args.cursor);
        const limit = parsePageLimit(args.limit);
        const client = await service.resolveClient(ctx);
        const orgId = await resolveOrgId({
          client,
          config,
          ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
          ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
        });
        const projectId = resolveProjectId(config, args.projectId);
        const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
        const pagination = {
          ...(cursor !== undefined ? { cursor } : {}),
          ...(limit !== undefined ? { limit } : {}),
        };

        if (args.parentAgentId !== undefined) {
          for (const filter of SUBAGENT_UNSUPPORTED_FILTERS) {
            if (args[filter] !== undefined) {
              throw new OmnaraInvalidArgumentError(
                `${filter} cannot be used with parentAgentId; subagent listings support only cursor and limit.`,
              );
            }
          }
          const response = await omnaraSdk.listAgentSubagents({
            client,
            path: { orgID: orgId, projectID: projectId, agentID: args.parentAgentId },
            query: pagination,
            ...signal,
          });
          const result: AgentListResult = {
            orgId: redactSecrets(orgId),
            projectId: redactSecrets(projectId),
            scope: 'subagents',
            agents: response.data.data.map(mapSubagentSummary),
            nextCursor: nextCursorOf(response.data.next_cursor),
          };
          return redactDeep(result);
        }

        const response = await omnaraSdk.listAgents({
          client,
          path: { orgID: orgId, projectID: projectId },
          query: {
            ...pagination,
            ...(args.name !== undefined ? { name: args.name } : {}),
            ...(args.agentProfileId !== undefined
              ? { agent_profile_id: args.agentProfileId }
              : {}),
            ...(args.includeSubagents !== undefined
              ? { include_subagents: args.includeSubagents }
              : {}),
            ...(args.includeArchived !== undefined
              ? { include_archived: args.includeArchived }
              : {}),
            ...(args.activityState !== undefined
              ? { activity_state: args.activityState }
              : {}),
            ...(args.sort !== undefined ? { sort: args.sort } : {}),
          },
          ...signal,
        });
        const result: AgentListResult = {
          orgId: redactSecrets(orgId),
          projectId: redactSecrets(projectId),
          scope: 'agents',
          agents: response.data.data.map(mapAgentSummary),
          nextCursor: nextCursorOf(response.data.next_cursor),
        };
        return redactDeep(result);
      } catch (error) {
        throw normalizeToolError(error);
      }
    },
  });

  const getAgentTool = defineTool({
    name: 'omnara_get_agent',
    description:
      'Read one Omnara agent by ID with its lifecycle state, activity, pending interactions, and machine count. Optionally includes bounded model usage totals.',
    parameters: {
      orgId: {
        type: 'string',
        description:
          'Organization ID (org_...). Overrides defaultOrgId; when omitted, the configured defaultOrgId is used, or the only organization visible to the credential.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...). Overrides defaultProjectId; when omitted, defaultProjectId is used. Use omnara_list_projects to find one.',
      },
      agentId: {
        type: 'string',
        required: true,
        description: 'Agent ID (agt_...) to read.',
      },
      includeUsage: {
        type: 'boolean',
        description: 'Include bounded all-time model usage totals for the agent.',
      },
    },
    timeoutMs: READ_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          orgId: { type: 'string', required: true },
          projectId: { type: 'string', required: true },
          managed: { type: 'boolean', required: true },
          machineCount: { type: 'integer', required: true },
          agentId: { type: 'string', required: true },
          agentName: { type: 'string', required: true },
          agentState: { type: 'string', enum: ['active', 'archived'], required: true },
          agentProfileId: { type: 'string' },
          parentAgentId: { type: 'string' },
          subagentKey: { type: 'string' },
          modelProvider: { type: 'string' },
          modelName: { type: 'string' },
          createdAt: { type: 'string', required: true },
          updatedAt: { type: 'string', required: true },
          archivedAt: { type: 'string' },
          activity: {
            type: 'object',
            additionalProperties: false,
            required: true,
            properties: {
              state: { type: 'string', enum: ACTIVITY_STATES },
              lastActivityAt: { type: 'string' },
              openQuestions: { type: 'integer', required: true },
              openPermissionRequests: { type: 'integer', required: true },
              runningProcesses: { type: 'integer', required: true },
              workingSubagents: { type: 'integer', required: true },
            },
          },
          usage: {
            type: 'object',
            additionalProperties: false,
            properties: {
              modelCalls: { type: 'number', required: true },
              inputTokens: { type: 'number', required: true },
              outputTokens: { type: 'number', required: true },
              effectiveUsd: { type: 'string', required: true },
            },
          },
        },
      },
      render(_args, value) {
        return renderGetAgent(value as GetAgentResult, config.maxRenderTextChars);
      },
    },
    async execute(args, exec) {
      try {
        assertNotAborted(exec.signal);
        const client = await service.resolveClient(ctx);
        const orgId = await resolveOrgId({
          client,
          config,
          ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
          ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
        });
        const projectId = resolveProjectId(config, args.projectId);
        const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
        const path = { orgID: orgId, projectID: projectId, agentID: args.agentId };
        const response = await omnaraSdk.getAgent({ client, path, ...signal });
        const data = response.data;
        const agent = data.agent;

        let usage: AgentUsageSummary | undefined;
        if (args.includeUsage === true) {
          const usageResponse = await omnaraSdk.getAgentUsage({ client, path, ...signal });
          const totals = usageResponse.data.totals;
          usage = {
            modelCalls: typeof totals?.model_calls === 'number' ? totals.model_calls : 0,
            inputTokens:
              typeof totals?.tokens?.input_tokens_total === 'number'
                ? totals.tokens.input_tokens_total
                : 0,
            outputTokens:
              typeof totals?.tokens?.output_tokens_total === 'number'
                ? totals.tokens.output_tokens_total
                : 0,
            effectiveUsd: redactSecrets(
              typeof totals?.cost?.effective_usd === 'string' ? totals.cost.effective_usd : '0',
            ),
          };
        }

        const result: GetAgentResult = {
          orgId: redactSecrets(orgId),
          projectId: redactSecrets(projectId),
          managed: data.managed === true,
          machineCount: Array.isArray(data.machine_ids) ? data.machine_ids.length : 0,
          agentId: redactSecrets(agent.id),
          agentName: redactSecrets(agent.name),
          agentState: redactSecrets(agent.state) as AgentState,
          ...(agent.agent_profile_id !== undefined
            ? { agentProfileId: redactSecrets(agent.agent_profile_id) }
            : {}),
          ...(agent.parent_agent_id !== undefined
            ? { parentAgentId: redactSecrets(agent.parent_agent_id) }
            : {}),
          ...(agent.subagent_key !== undefined
            ? { subagentKey: redactSecrets(agent.subagent_key) }
            : {}),
          ...(agent.model?.provider_config !== undefined
            ? { modelProvider: redactSecrets(agent.model.provider_config) }
            : {}),
          ...(agent.model?.name !== undefined
            ? { modelName: redactSecrets(agent.model.name) }
            : {}),
          createdAt: redactSecrets(agent.created_at),
          updatedAt: redactSecrets(agent.updated_at),
          ...(agent.archived_at !== undefined
            ? { archivedAt: redactSecrets(agent.archived_at) }
            : {}),
          activity: mapAgentActivity(agent),
          ...(usage !== undefined ? { usage } : {}),
        };
        return redactDeep(result);
      } catch (error) {
        throw normalizeToolError(error);
      }
    },
  });

  const launchAgentTool = defineTool({
    name: 'omnara_launch_agent',
    description:
      'Launch a new Omnara agent from an agent profile, optionally with a name and initial message. Returns the stable agent ID and whether an earlier request was replayed.',
    parameters: {
      orgId: {
        type: 'string',
        description:
          'Organization ID (org_...). Overrides defaultOrgId; when omitted, the configured defaultOrgId is used, or the only organization visible to the credential.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...). Overrides defaultProjectId; when omitted, defaultProjectId is used. Use omnara_list_projects to find one.',
      },
      profile: {
        type: 'string',
        required: true,
        description: 'Agent profile ID (aprf_...) to launch.',
      },
      name: {
        type: 'string',
        description: 'Optional agent name; omit to inherit the profile name.',
      },
      message: {
        type: 'string',
        description: 'Optional initial text message sent to the new agent.',
      },
      idempotencyKey: {
        type: 'string',
        description:
          'Optional 1-255 character caller key. Reuse the same key when retrying after a disconnect so the same agent is returned instead of launching another.',
      },
    },
    timeoutMs: MUTATION_TIMEOUT_MS,
    isConcurrencySafe: () => false,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          orgId: { type: 'string', required: true },
          projectId: { type: 'string', required: true },
          agentId: { type: 'string', required: true },
          agentName: { type: 'string', required: true },
          agentState: { type: 'string', enum: ['active', 'archived'], required: true },
          agentProfileId: { type: 'string' },
          createdAt: { type: 'string', required: true },
          updatedAt: { type: 'string', required: true },
          inputId: { type: 'string' },
          idempotencyKey: { type: 'string', required: true },
          replayed: { type: 'boolean', required: true },
        },
      },
      render(_args, value) {
        return renderLaunchAgent(value as LaunchAgentResult, config.maxRenderTextChars);
      },
    },
    async execute(args, exec) {
      try {
        assertNotAborted(exec.signal);
        const client = await service.resolveClient(ctx);
        const orgId = await resolveOrgId({
          client,
          config,
          ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
          ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
        });
        const projectId = resolveProjectId(config, args.projectId);
        const idempotencyKey = resolveIdempotencyKey(args.idempotencyKey, () =>
          service.nextIdempotencyKey(),
        );
        const response = await omnaraSdk.createAgent({
          client,
          path: { orgID: orgId, projectID: projectId },
          body: {
            profile: args.profile,
            ...(args.name !== undefined ? { name: args.name } : {}),
            ...(args.message !== undefined ? { message: args.message } : {}),
          },
          headers: { 'Idempotency-Key': idempotencyKey },
          ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
        });
        const data = response.data;
        const agent = data.agent;
        const agentInput = 'agent_input' in data ? data.agent_input : undefined;
        const status = response.response !== undefined ? response.response.status : 0;
        const result: LaunchAgentResult = {
          orgId: redactSecrets(orgId),
          projectId: redactSecrets(projectId),
          agentId: redactSecrets(agent.id),
          agentName: redactSecrets(agent.name),
          agentState: redactSecrets(agent.state) as AgentState,
          ...(agent.agent_profile_id !== undefined
            ? { agentProfileId: redactSecrets(agent.agent_profile_id) }
            : {}),
          createdAt: redactSecrets(agent.created_at),
          updatedAt: redactSecrets(agent.updated_at),
          ...(agentInput !== undefined && agentInput !== null
            ? { inputId: redactSecrets(agentInput.id) }
            : {}),
          idempotencyKey: redactSecrets(idempotencyKey),
          replayed: status === 200,
        };
        return redactDeep(result);
      } catch (error) {
        throw normalizeToolError(error);
      }
    },
  });

  const sendMessageTool = defineTool({
    name: 'omnara_send_message',
    description:
      'Send a text message to an Omnara agent and return the stable input ID, delivery state, and whether the request was replayed.',
    parameters: {
      orgId: {
        type: 'string',
        description:
          'Organization ID (org_...). Overrides defaultOrgId; when omitted, the configured defaultOrgId is used, or the only organization visible to the credential.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...). Overrides defaultProjectId; when omitted, defaultProjectId is used. Use omnara_list_projects to find one.',
      },
      agentId: {
        type: 'string',
        required: true,
        description: 'Agent ID (agt_...) that receives the message.',
      },
      message: {
        type: 'string',
        required: true,
        description: 'Plain-text message content to send.',
      },
      deliveryMode: {
        type: 'string',
        enum: DELIVERY_MODES,
        description: 'queued waits for the agent to be free; steering reaches it at its next model call. Defaults to queued.',
      },
      idempotencyKey: {
        type: 'string',
        description:
          'Optional 1-255 character caller key. Reuse the same key when retrying after a disconnect so the message is not sent twice.',
      },
    },
    timeoutMs: MUTATION_TIMEOUT_MS,
    isConcurrencySafe: () => false,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          orgId: { type: 'string', required: true },
          projectId: { type: 'string', required: true },
          agentId: { type: 'string', required: true },
          inputId: { type: 'string', required: true },
          inputState: {
            type: 'string',
            enum: ['scheduled', 'received', 'resolved', 'canceled'],
            required: true,
          },
          deliveryMode: {
            type: 'string',
            enum: ['queued', 'steering', 'immediate'],
            required: true,
          },
          queuedAt: { type: 'string', required: true },
          idempotencyKey: { type: 'string', required: true },
          replayed: { type: 'boolean', required: true },
        },
      },
      render(_args, value) {
        return renderSendMessage(value as SendMessageResult, config.maxRenderTextChars);
      },
    },
    async execute(args, exec) {
      try {
        assertNotAborted(exec.signal);
        const client = await service.resolveClient(ctx);
        const orgId = await resolveOrgId({
          client,
          config,
          ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
          ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
        });
        const projectId = resolveProjectId(config, args.projectId);
        const idempotencyKey = resolveIdempotencyKey(args.idempotencyKey, () =>
          service.nextIdempotencyKey(),
        );
        const response = await omnaraSdk.createAgentInput({
          client,
          path: { orgID: orgId, projectID: projectId, agentID: args.agentId },
          body: {
            content_blocks: [{ type: 'text', text: args.message }],
            ...(args.deliveryMode !== undefined ? { delivery_mode: args.deliveryMode } : {}),
          },
          headers: { 'Idempotency-Key': idempotencyKey },
          ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
        });
        const input = response.data.agent_input;
        const status = response.response !== undefined ? response.response.status : 0;
        const result: SendMessageResult = {
          orgId: redactSecrets(orgId),
          projectId: redactSecrets(projectId),
          agentId: redactSecrets(input.agent_id ?? args.agentId),
          inputId: redactSecrets(input.id),
          inputState: input.state as InputState,
          deliveryMode: input.delivery_mode as DeliveryMode,
          queuedAt: redactSecrets(input.queued_at),
          idempotencyKey: redactSecrets(idempotencyKey),
          replayed: status === 200,
        };
        return redactDeep(result);
      } catch (error) {
        throw normalizeToolError(error);
      }
    },
  });

  const cancelAgentTool = defineTool({
    name: 'omnara_cancel_agent',
    description:
      'Request cancellation of an Omnara agent, or cancel one queued backlog input when an input ID is supplied. Returns what the server reported as affected.',
    parameters: {
      orgId: {
        type: 'string',
        description:
          'Organization ID (org_...). Overrides defaultOrgId; when omitted, the configured defaultOrgId is used, or the only organization visible to the credential.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...). Overrides defaultProjectId; when omitted, defaultProjectId is used. Use omnara_list_projects to find one.',
      },
      agentId: {
        type: 'string',
        required: true,
        description: 'Agent ID (agt_...) whose work should be canceled.',
      },
      inputId: {
        type: 'string',
        description:
          'Queued or scheduled input ID (ain_...). When set, cancels only that input instead of the agent.',
      },
    },
    timeoutMs: MUTATION_TIMEOUT_MS,
    isConcurrencySafe: () => false,
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              orgId: { type: 'string', required: true },
              projectId: { type: 'string', required: true },
              agentId: { type: 'string', required: true },
              target: { type: 'string', const: 'agent', required: true },
              runtimeCancelRequested: { type: 'boolean', required: true },
              affected: { type: 'boolean', required: true },
              eventId: { type: 'string' },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              orgId: { type: 'string', required: true },
              projectId: { type: 'string', required: true },
              agentId: { type: 'string', required: true },
              target: { type: 'string', const: 'backlog_input', required: true },
              inputId: { type: 'string', required: true },
              ok: { type: 'boolean', required: true },
            },
          },
        ],
      },
      render(_args, value) {
        return renderCancelAgent(value as CancelAgentResult, config.maxRenderTextChars);
      },
    },
    async execute(args, exec) {
      try {
        assertNotAborted(exec.signal);
        const client = await service.resolveClient(ctx);
        const orgId = await resolveOrgId({
          client,
          config,
          ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
          ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
        });
        const projectId = resolveProjectId(config, args.projectId);
        const signal = exec.signal !== undefined ? { signal: exec.signal } : {};

        if (args.inputId !== undefined) {
          const response = await omnaraSdk.cancelQueuedBacklogInput({
            client,
            path: {
              orgID: orgId,
              projectID: projectId,
              agentID: args.agentId,
              inputID: args.inputId,
            },
            ...signal,
          });
          const result: CancelAgentResult = {
            orgId: redactSecrets(orgId),
            projectId: redactSecrets(projectId),
            agentId: redactSecrets(args.agentId),
            target: 'backlog_input',
            inputId: redactSecrets(args.inputId),
            ok: response.data.ok === true,
          };
          return redactDeep(result);
        }

        const response = await omnaraSdk.cancelAgent({
          client,
          path: { orgID: orgId, projectID: projectId, agentID: args.agentId },
          ...signal,
        });
        const data = response.data;
        const eventId =
          data.event !== null &&
          data.event !== undefined &&
          typeof data.event.id === 'string'
            ? redactSecrets(data.event.id)
            : undefined;
        const result: CancelAgentResult = {
          orgId: redactSecrets(orgId),
          projectId: redactSecrets(projectId),
          agentId: redactSecrets(args.agentId),
          target: 'agent',
          runtimeCancelRequested: data.runtime_cancel_requested === true,
          affected: data.affected === true,
          ...(eventId !== undefined ? { eventId } : {}),
        };
        return redactDeep(result);
      } catch (error) {
        throw normalizeToolError(error);
      }
    },
  });

  const archiveAgentTool = defineTool({
    name: 'omnara_archive_agent',
    description:
      'Archive an Omnara agent so it no longer appears in default listings. Returns the archived agent state.',
    parameters: {
      orgId: {
        type: 'string',
        description:
          'Organization ID (org_...). Overrides defaultOrgId; when omitted, the configured defaultOrgId is used, or the only organization visible to the credential.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...). Overrides defaultProjectId; when omitted, defaultProjectId is used. Use omnara_list_projects to find one.',
      },
      agentId: {
        type: 'string',
        required: true,
        description: 'Agent ID (agt_...) to archive.',
      },
    },
    timeoutMs: MUTATION_TIMEOUT_MS,
    isConcurrencySafe: () => false,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          orgId: { type: 'string', required: true },
          projectId: { type: 'string', required: true },
          agentId: { type: 'string', required: true },
          agentName: { type: 'string', required: true },
          agentState: { type: 'string', enum: ['active', 'archived'], required: true },
          archivedAt: { type: 'string' },
        },
      },
      render(_args, value) {
        return renderArchiveAgent(value as ArchiveAgentResult, config.maxRenderTextChars);
      },
    },
    async execute(args, exec) {
      try {
        assertNotAborted(exec.signal);
        const client = await service.resolveClient(ctx);
        const orgId = await resolveOrgId({
          client,
          config,
          ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
          ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
        });
        const projectId = resolveProjectId(config, args.projectId);
        const response = await omnaraSdk.archiveAgent({
          client,
          path: { orgID: orgId, projectID: projectId, agentID: args.agentId },
          ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
        });
        const agent = response.data.agent;
        const result: ArchiveAgentResult = {
          orgId: redactSecrets(orgId),
          projectId: redactSecrets(projectId),
          agentId: redactSecrets(agent.id),
          agentName: redactSecrets(agent.name),
          agentState: redactSecrets(agent.state) as AgentState,
          ...(agent.archived_at !== undefined
            ? { archivedAt: redactSecrets(agent.archived_at) }
            : {}),
        };
        return redactDeep(result);
      } catch (error) {
        throw normalizeToolError(error);
      }
    },
  });

  const disposers = [
    ctx.tools.register(listAgentsTool),
    ctx.tools.register(getAgentTool),
    ctx.tools.register(launchAgentTool),
    ctx.tools.register(sendMessageTool),
    ctx.tools.register(cancelAgentTool),
    ctx.tools.register(archiveAgentTool),
  ];
  return () => {
    for (const dispose of disposers.reverse()) dispose();
  };
}
