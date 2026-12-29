import { Config } from '../../src/config.js';
import type { Config as ConfigType, LiveConfig } from '../../src/config.js';
import type { OmnaraService } from '../../src/service.js';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { registerProjectTools } from '../../src/tools/projects.js';
import { registerAgentTools } from '../../src/tools/agents.js';
import { registerEventTools } from '../../src/tools/events.js';
import { registerInteractionTools } from '../../src/tools/interactions.js';
import { registerArtifactTools } from '../../src/tools/artifacts.js';
import { registerMemoryTools } from '../../src/tools/memory.js';
import { registerAuthTools } from '../../src/tools/auth.js';
import { registerTokenTool } from '../../src/tools/tokens.js';
import { registerAgentConfigTool } from '../../src/tools/agent-config.js';
import { registerAgentProfileTools } from '../../src/tools/agent-profiles.js';
import { registerSkillTools } from '../../src/tools/skills.js';
import { registerCronTriggerTools } from '../../src/tools/cron-triggers.js';
import { registerUsageTool } from '../../src/tools/usage.js';
import { createHarness, execFor } from './omnara-tools.js';
import type { HarnessOptions } from './omnara-tools.js';

export const PAT_FUZZ = 'omnara_pat_v1_FuzzPat123456';
export const ORG_FUZZ = 'omnara_org_v1_FuzzOrg654321';
export const DEVICE_FUZZ = 'devcode_fuzz_9f8e7d6c5b4a';
export const ARTIFACT_PAYLOAD = 'artifact-payload-sentinel-7f3a9c2e';
export const MEMORY_PAYLOAD = 'memory-payload-sentinel-4b8e2d6f';

export const SECRET_SENTINELS = [PAT_FUZZ, ORG_FUZZ, DEVICE_FUZZ] as const;
export const PAYLOAD_SENTINELS = [ARTIFACT_PAYLOAD, MEMORY_PAYLOAD] as const;
export const ALL_SENTINELS = [...SECRET_SENTINELS, ...PAYLOAD_SENTINELS] as const;

export const ORG = 'org_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const PROJ = 'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const APRF = 'aprf_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const AGT = 'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const AIN = 'ain_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const TRN = 'trn_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MCC = 'mcc_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const TCL = 'tcl_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const INT = 'int_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const ART = 'art_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MST = 'mst_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const ACFG = 'acfg_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MDL = 'mdl_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MREV = 'mrev_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MCH = 'mch_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const POOL = 'mpo_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const USR = 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const ACTR = 'actr_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const EVT1 = 'evt_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const EVT2 = 'evt_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const EVT3 = 'evt_cccccccccccccccccccccccccc';
export const CREATED = '2026-01-01T00:00:00.000Z';
export const UPDATED = '2026-01-02T00:00:00.000Z';
export const DIGEST = `sha256:${'b'.repeat(64)}`;

export const ALL_SECRET_TEXT = `${PAT_FUZZ} ${ORG_FUZZ} ${DEVICE_FUZZ}`;
export const ALL_PAYLOAD_TEXT = `${ARTIFACT_PAYLOAD} ${MEMORY_PAYLOAD}`;

export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

export function textResponse(
  body: string,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(body, { status, headers });
}

export function poisonedErrorBody(): Record<string, unknown> {
  return {
    error: `Upstream failed ${PAT_FUZZ} ${ORG_FUZZ} ${DEVICE_FUZZ}`,
    error_description: `Detailed failure Bearer ${PAT_FUZZ} ${ORG_FUZZ} ${DEVICE_FUZZ}`,
    code: PAT_FUZZ,
    // Unknown top-level fields are ignored by ApiError; payload sentinels in
    // the error body must never be echoed by the tool.
    artifact_payload: ARTIFACT_PAYLOAD,
    memory_payload: MEMORY_PAYLOAD,
    meta: { artifact: ARTIFACT_PAYLOAD, memory: MEMORY_PAYLOAD },
  };
}

export function poisonedErrorHeaders(): Record<string, string> {
  return {
    'x-request-id': PAT_FUZZ,
    'x-omnara-debug': ORG_FUZZ,
    'x-device-echo': DEVICE_FUZZ,
    'x-artifact-payload': ARTIFACT_PAYLOAD,
    'x-memory-payload': MEMORY_PAYLOAD,
    // Above the SDK's retry-after cap, so retryable 5xx responses return
    // immediately with the sanitized error instead of sleeping in retries.
    'retry-after': '120',
  };
}

export function poisonedErrorResponse(status: number): Response {
  return jsonResponse(poisonedErrorBody(), status, poisonedErrorHeaders());
}

export function createScriptedFetch(
  handler: (request: Request, init?: RequestInit) => Response | Promise<Response>,
) {
  const requests: Request[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const request = input instanceof Request ? input.clone() : new Request(input, init);
    requests.push(request);
    return handler(request, init);
  }) as typeof fetch;
  return { fetchImpl, requests };
}

export function registerAllProductionTools(
  ctx: never,
  config: ConfigType,
  service: OmnaraService,
): () => void {
  const disposers = [
    registerProjectTools(ctx, config, service),
    registerAgentTools(ctx, config, service),
    registerEventTools(ctx, config, service),
    registerInteractionTools(ctx, config, service),
    registerArtifactTools(ctx, config, service),
    registerMemoryTools(ctx, config, service),
    registerAuthTools(ctx, config, service),
    registerTokenTool(ctx, config, service),
    registerAgentConfigTool(ctx, config, service),
    registerAgentProfileTools(ctx, config, service),
    registerSkillTools(ctx, config, service),
    registerCronTriggerTools(ctx, config, service),
    registerUsageTool(ctx, config, service),
  ];
  return () => {
    for (const dispose of [...disposers].reverse()) dispose();
  };
}

export function createAllToolsHarness(options: HarnessOptions = {}) {
  const config =
    options.config ??
    Config({
      defaultOrgId: ORG,
      defaultProjectId: PROJ,
      maxPollWaitMs: 300,
      defaultWaitTimeoutMs: 1_200,
    });
  return createHarness(registerAllProductionTools, {
    config,
    stored: { value: PAT_FUZZ, source: 'env' },
    ...options,
  });
}

const DEVICE_AUTH_METADATA = {
  issuer: 'https://app.omnara.com',
  device_authorization_endpoint: 'https://app.omnara.com/oauth/device_authorization',
  token_endpoint: 'https://app.omnara.com/oauth/token',
  grant_types_supported: ['urn:ietf:params:oauth:grant-type:device_code'],
  token_endpoint_auth_methods_supported: ['none'],
};

export interface FuzzContext {
  harness: ReturnType<typeof createAllToolsHarness>;
  requests: Request[];
  setHandler: (
    handler: (request: Request, init?: RequestInit) => Response | Promise<Response>,
  ) => void;
  fetchImpl: typeof fetch;
  loginSessionId: string;
  dispose: () => void;
}

/**
 * Build an all-tools harness and run a real `omnara_login_start` against a
 * scripted OAuth server so the pending device code (DEVICE_FUZZ) is registered
 * as an ephemeral secret through the production path before fuzzing.
 */
export async function createFuzzContext(
  options: {
    handler?: (request: Request, init?: RequestInit) => Response | Promise<Response>;
    config?: LiveConfig;
  } = {},
): Promise<FuzzContext> {
  let currentHandler =
    options.handler ?? (() => jsonResponse({ error: 'unexpected fuzz route' }, 404));
  const { fetchImpl, requests } = createScriptedFetch((request, init) => {
    const url = new URL(request.url);
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return jsonResponse(DEVICE_AUTH_METADATA);
    }
    if (url.pathname === '/oauth/device_authorization') {
      return jsonResponse({
        device_code: DEVICE_FUZZ,
        user_code: 'FUZZ-CODE',
        verification_uri: 'https://app.omnara.com/device',
        verification_uri_complete: 'https://app.omnara.com/device?code=FUZZ-CODE',
        expires_in: 600,
        interval: 1,
      });
    }
    return currentHandler(request, init);
  });
  const harness = createAllToolsHarness({
    ...(options.config !== undefined ? { config: options.config } : {}),
    deps: { fetch: fetchImpl },
  });
  const loginStart = harness.byName.get('omnara_login_start');
  if (loginStart === undefined) throw new Error('missing omnara_login_start');
  const loginStartResult = (await loginStart.execute({}, execFor())) as { loginSessionId: string };
  requests.length = 0;
  return {
    harness,
    requests,
    setHandler(handler) {
      currentHandler = handler;
    },
    fetchImpl,
    loginSessionId: loginStartResult.loginSessionId,
    dispose() {
      harness.dispose();
    },
  };
}

export function allStrings(value: unknown, seen = new WeakSet<object>()): string[] {
  if (typeof value === 'string') return [value];
  if (value === null || typeof value !== 'object') return [];
  if (seen.has(value)) return [];
  seen.add(value);
  if (value instanceof Error) {
    const strings = [value.name, value.message];
    for (const key of Object.keys(value)) {
      strings.push(key, ...allStrings((value as unknown as Record<string, unknown>)[key], seen));
    }
    const cause = (value as Error & { cause?: unknown }).cause;
    if (cause !== undefined) strings.push(...allStrings(cause, seen));
    return strings;
  }
  if (Array.isArray(value)) return value.flatMap((item) => allStrings(item, seen));
  return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => [
    key,
    ...allStrings(item, seen),
  ]);
}

export function findSentinels(
  value: unknown,
  sentinels: readonly string[] = ALL_SENTINELS,
): string[] {
  const strings = allStrings(value);
  const hits: string[] = [];
  for (const sentinel of sentinels) {
    if (strings.some((text) => text.includes(sentinel))) hits.push(sentinel);
  }
  return hits;
}

export function assertNoSentinels(
  value: unknown,
  label: string,
  sentinels: readonly string[] = ALL_SENTINELS,
): void {
  const hits = findSentinels(value, sentinels);
  if (hits.length > 0) {
    throw new Error(`${label} leaked sentinel(s): ${hits.join(', ')}`);
  }
}

export function renderedText(tool: ToolDefinition, args: unknown, value: unknown): string {
  const blocks = tool.output.render(args, value as never);
  return blocks
    .map((block) => (block.type === 'text' && typeof block.text === 'string' ? block.text : ''))
    .join('\n');
}

export function assertResultClean(tool: ToolDefinition, args: unknown, value: unknown): void {
  assertNoSentinels(value, `${tool.name} canonical result`);
  const blocks = tool.output.render(args, value as never);
  assertNoSentinels(blocks, `${tool.name} rendered blocks`);
  assertNoSentinels(tool.presentCall?.(args), `${tool.name} presentCall`);
  assertNoSentinels(
    tool.presentResult?.(args, { content: blocks, isError: false }),
    `${tool.name} presentResult`,
  );
}

// ---------------------------------------------------------------------------
// Valid SDK-shaped poisoned fixtures.
// ---------------------------------------------------------------------------

export function currentUserFixture() {
  return {
    user: {
      id: USR,
      email: `user+${PAT_FUZZ}@example.test`,
      display_name: `User ${ORG_FUZZ}`,
    },
    orgs: [
      {
        id: ORG,
        name: `Org ${PAT_FUZZ}`,
        role: DEVICE_FUZZ,
        created_at: CREATED,
      },
    ],
  };
}

export function agentConfigModel() {
  return {
    provider_config: 'anthropic',
    name: `model-${ORG_FUZZ}`,
    provider_model_slug: 'claude-sonnet-4',
    configured_model_id: MDL,
    current_revision_id: MREV,
    api_format: 'anthropic-messages',
    api_variant: 'default',
    context_window_tokens: 200_000,
    max_output_tokens: 8_192,
    default_cache_retention: 'short',
    supports_tools: true,
    supports_reasoning: true,
    default_reasoning_effort: 'medium',
    supported_reasoning_efforts: ['low', 'medium', 'high'],
    input_modalities: ['text'],
    output_modalities: ['text'],
  };
}

export function agentConfigSummaryFixture() {
  return {
    id: ACFG,
    org_id: ORG,
    project_id: PROJ,
    effective_definition_hash: 'sha256:abc',
    model: agentConfigModel(),
    created_at: CREATED,
  };
}

export function agentConfigFixture() {
  return {
    ...agentConfigSummaryFixture(),
    compiled_definition: {
      instruction: `Do the work ${PAT_FUZZ}`,
      model: { configured_model_id: MDL },
    },
  };
}

export function agentFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: AGT,
    org_id: ORG,
    project_id: PROJ,
    agent_profile_id: APRF,
    state: 'active',
    name: `A ${PAT_FUZZ} ${ORG_FUZZ}`,
    subagent_key: DEVICE_FUZZ,
    model: { provider_config: `prov-${PAT_FUZZ}`, name: `model-${ORG_FUZZ}` },
    activity: {
      state: 'running',
      last_activity_at: UPDATED,
      open_interactions: { question_count: 1, permission_request_count: 2 },
      running_processes: { count: 1, process_ids: ['prc_aaaaaaaaaaaaaaaaaaaaaaaaaa'] },
      working_subagents: { count: 0, agent_ids: [] },
    },
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

export function agentInputFixture() {
  return {
    id: AIN,
    agent_id: AGT,
    state: 'received',
    delivery_mode: 'queued',
    input_kind: 'content',
    queued_at: CREATED,
    input_idempotency_key: `echo-${PAT_FUZZ}`,
  };
}

export function launchAgentResponse() {
  return {
    agent: agentFixture(),
    agent_config: agentConfigFixture(),
    machine_bindings: [],
    agent_input: agentInputFixture(),
  };
}

export function getAgentResponse() {
  return {
    agent: agentFixture(),
    managed: false,
    machine_ids: [MCH],
    mcp_connections: [],
  };
}

export function usageFixture() {
  return {
    totals: {
      model_calls: 3,
      tokens: {
        input_tokens_total: 100,
        uncached_input_tokens: 80,
        cache_read_input_tokens: 10,
        cache_write_input_tokens: 10,
        output_tokens_total: 50,
        reasoning_output_tokens: 5,
      },
      cost: {
        provider_reported_usd: '0.10',
        model_calls_with_reported_cost: 2,
        effective_usd: '0.12',
        model_calls_with_effective_cost: 3,
      },
    },
    by_model: [],
  };
}

export function projectsPage() {
  return {
    data: [
      {
        id: PROJ,
        org_id: ORG,
        name: `P ${PAT_FUZZ} ${ORG_FUZZ}`,
        created_at: CREATED,
        updated_at: UPDATED,
        access: {
          can_read: true,
          can_manage: true,
          can_manage_access: false,
          can_operate: true,
        },
      },
    ],
    next_cursor: `cur-${DEVICE_FUZZ}`,
  };
}

export function profilesPage() {
  return {
    data: [
      {
        id: APRF,
        org_id: ORG,
        project_id: PROJ,
        name: `Prof ${PAT_FUZZ}`,
        current_config_id: ACFG,
        current_generation: 1,
        created_at: CREATED,
        updated_at: UPDATED,
        current_config: agentConfigSummaryFixture(),
      },
    ],
    next_cursor: `cur-${ORG_FUZZ}-${DEVICE_FUZZ}`,
  };
}

export function poolsPage() {
  return {
    data: [
      {
        id: POOL,
        org_id: ORG,
        name: `Pool ${PAT_FUZZ}`,
        management_kind: 'tenant',
        description: ALL_SECRET_TEXT,
        provider: `prov-${ORG_FUZZ}`,
        default_machine_cpu: null,
        default_machine_memory_mb: null,
        default_machine_env: {},
        default_machine_secret_env: {},
        default_machine_provider_options: {},
        default_cwd: '/workspace',
        provider_config: {},
        runtime_protection_enabled: false,
        max_total_machines: 10,
        max_total_cpu: null,
        max_total_memory_mb: null,
        min_machine_cpu: null,
        min_machine_memory_mb: null,
        max_machine_cpu: null,
        max_machine_memory_mb: null,
        delete_after_idle_minutes: null,
        metadata: {},
        created_at: CREATED,
        updated_at: UPDATED,
        usage: { machines: 2, cpu: 4, memory_mb: 8192 },
      },
    ],
    next_cursor: `cur-${DEVICE_FUZZ}`,
  };
}

export function machinesPage() {
  return {
    data: [
      {
        id: MCH,
        org_id: ORG,
        source_kind: 'byo',
        display_name: `Mach ${PAT_FUZZ}`,
        description: ALL_SECRET_TEXT,
        provider: `prov-${ORG_FUZZ}`,
        lifecycle_state: 'active',
        connection_state: 'online',
        last_observed_at: null,
        deleted_at: null,
        created_at: CREATED,
        updated_at: UPDATED,
        access: { can_manage: true, sources: [] },
      },
    ],
    next_cursor: `cur-${DEVICE_FUZZ}`,
  };
}

export function agentsPage() {
  return { data: [agentFixture()], next_cursor: `cur-${DEVICE_FUZZ}` };
}

export function subagentsPage() {
  return {
    data: [
      {
        id: 'agt_zzzzzzzzzzzzzzzzzzzzzzzzzz',
        project_id: PROJ,
        agent_profile_id: APRF,
        parent_agent_id: AGT,
        subagent_key: DEVICE_FUZZ,
        name: `Sub ${PAT_FUZZ} ${ORG_FUZZ}`,
        state: 'active',
        activity: {
          state: 'running',
          last_activity_at: UPDATED,
          open_interactions: { question_count: 0, permission_request_count: 0 },
          running_processes: { count: 0, process_ids: [] },
          working_subagents: { count: 0, agent_ids: [] },
        },
        has_subagents: false,
        created_at: CREATED,
        updated_at: UPDATED,
      },
    ],
    next_cursor: `cur-${DEVICE_FUZZ}`,
  };
}

export function agentInputEvent(sequence: number, text: string) {
  return {
    id: EVT1,
    org_id: ORG,
    project_id: PROJ,
    agent_id: AGT,
    agent_profile_id: null,
    parent_agent_id: null,
    root_agent_id: AGT,
    turn_id: TRN,
    turn_sequence: 1,
    is_opening_event: true,
    sequence,
    event_kind: 'agent_input',
    agent_input_id: AIN,
    input_kind: 'content',
    content_blocks: [{ type: 'text', text }],
    created_at: CREATED,
  };
}

export function modelOutputEvent(sequence: number, text: string) {
  return {
    id: EVT2,
    org_id: ORG,
    project_id: PROJ,
    agent_id: AGT,
    agent_profile_id: null,
    parent_agent_id: null,
    root_agent_id: AGT,
    turn_id: TRN,
    turn_sequence: 1,
    is_opening_event: false,
    sequence,
    event_kind: 'model_output',
    model_call_context_id: MCC,
    stop_reason: 'end_turn',
    content_blocks: [
      { type: 'text', text },
      { type: 'reasoning', text: `Reasoning ${PAT_FUZZ}` },
      { type: 'error', text: `Error ${ORG_FUZZ}` },
      { type: 'media_ref', artifact_id: ART },
      {
        type: 'tool_call',
        tool_call_id: TCL,
        tool_type: 'built_in',
        event_kind: 'model_output',
        model_call_context_id: MCC,
        stop_reason: 'end_turn',
        name: `tool-${PAT_FUZZ}`,
        input: { secret: ORG_FUZZ, device: DEVICE_FUZZ },
        content_blocks: [],
        created_at: CREATED,
      },
    ],
    created_at: CREATED,
  };
}

export function toolResultEvent(sequence: number, text: string) {
  return {
    id: EVT3,
    org_id: ORG,
    project_id: PROJ,
    agent_id: AGT,
    agent_profile_id: null,
    parent_agent_id: null,
    root_agent_id: AGT,
    turn_id: TRN,
    turn_sequence: 1,
    is_opening_event: false,
    sequence,
    event_kind: 'tool_result',
    tool_call_id: TCL,
    outcome: 'succeeded',
    content_blocks: [
      { type: 'text', text },
      { type: 'structured_data', value: { secret: ALL_SECRET_TEXT } },
      { type: 'media_ref', artifact_id: ART },
    ],
    created_at: CREATED,
  };
}

export function eventsPage() {
  return {
    data: [
      agentInputEvent(1, ALL_SECRET_TEXT),
      modelOutputEvent(2, `Output ${ALL_SECRET_TEXT}`),
      toolResultEvent(3, `Result ${ALL_SECRET_TEXT}`),
    ],
    next_after_sequence: 3,
    next_before_sequence: null,
    has_more: false,
  };
}

export function turnsPage() {
  return {
    data: [
      {
        id: TRN,
        agent_id: AGT,
        turn_sequence: 1,
        event_count: 2,
        opening_events: [agentInputEvent(1, ALL_SECRET_TEXT)],
        latest_event: modelOutputEvent(2, `Latest ${ALL_SECRET_TEXT}`),
        latest_semantic_event: modelOutputEvent(2, `Semantic ${ALL_SECRET_TEXT}`),
        started_at: CREATED,
        updated_at: UPDATED,
      },
    ],
    next_before_turn_sequence: null,
  };
}

export function turnEventsPage() {
  return {
    data: [
      agentInputEvent(1, ALL_SECRET_TEXT),
      modelOutputEvent(2, `Turn output ${ALL_SECRET_TEXT}`),
    ],
    next_before_sequence: null,
  };
}

export function interactionFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: INT,
    org_id: ORG,
    project_id: PROJ,
    agent_id: AGT,
    tool_call_id: TCL,
    tool_name: `tool-${PAT_FUZZ}`,
    agent_name: `Agent-${ORG_FUZZ}`,
    subagent_key: DEVICE_FUZZ,
    interaction_kind: 'permission',
    state: 'open',
    request: {
      title: `Title ${PAT_FUZZ}`,
      context: [{ label: `label-${ORG_FUZZ}`, value: `value-${DEVICE_FUZZ}` }],
      questions: [
        {
          prompt: `Prompt ${PAT_FUZZ}`,
          multiple: false,
          options: [
            { label: `OptA-${ORG_FUZZ}`, allows_text: false },
            { label: `OptB-${DEVICE_FUZZ}`, allows_text: true },
          ],
        },
      ],
    },
    created_at: CREATED,
    ...overrides,
  };
}

export function interactionListResponse() {
  return {
    data: [interactionFixture()],
    next_cursor: `cur-${PAT_FUZZ}-${ORG_FUZZ}-${DEVICE_FUZZ}`,
  };
}

export function interactionResolveResponse() {
  return interactionFixture({
    state: 'resolved',
    resolution: {
      answers: [
        {
          option_indices: [0],
          text: `Answer ${PAT_FUZZ} ${ORG_FUZZ} ${DEVICE_FUZZ}`,
        },
      ],
    },
    resolved_at: UPDATED,
  });
}

export function artifactFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: ART,
    org_id: ORG,
    project_id: PROJ,
    agent_id: AGT,
    content_type: `text/${ORG_FUZZ}`,
    filename: `file-${PAT_FUZZ}.txt`,
    digest: `digest-${DEVICE_FUZZ}`,
    size_bytes: 11,
    created_at: CREATED,
    ...overrides,
  };
}

export function memoryStoreFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: MST,
    project_id: PROJ,
    name: 'fuzz-store',
    description: ALL_SECRET_TEXT,
    agent_access: 'read_write',
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

export function memoryStoreListResponse() {
  return {
    data: [memoryStoreFixture()],
    next_cursor: `cur-${PAT_FUZZ}-${ORG_FUZZ}-${DEVICE_FUZZ}`,
  };
}

export function memoryFilesListResponse() {
  return {
    data: [
      {
        path: `notes-${PAT_FUZZ}-${ORG_FUZZ}.txt`,
        type: 'file',
        size_bytes: 12,
        modified_at: UPDATED,
      },
      { path: `dir-${DEVICE_FUZZ}`, type: 'directory', modified_at: UPDATED },
    ],
    next_cursor: `cur-${DEVICE_FUZZ}`,
  };
}

export interface SseResponseOptions {
  signal?: AbortSignal | null;
  closeAfter?: boolean;
}

export function sseResponse(frames: string[], options: SseResponseOptions = {}): Response {
  const encoder = new TextEncoder();
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      if (options.closeAfter !== false) {
        closed = true;
        controller.close();
        return;
      }
      const abort = () => {
        if (closed) return;
        closed = true;
        try {
          controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        } catch {
          // Stream already closed by the reader.
        }
      };
      if (options.signal?.aborted === true) {
        abort();
        return;
      }
      options.signal?.addEventListener('abort', abort, { once: true });
    },
    cancel() {
      closed = true;
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}
