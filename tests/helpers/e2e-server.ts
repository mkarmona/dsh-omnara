import { createHash } from 'node:crypto';
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { Context } from '@deepseek-ai/cordis';
import type { Fiber } from '@deepseek-ai/cordis';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { Config } from '../../src/config.js';
import type { Config as ConfigType, LiveConfig } from '../../src/config.js';
import { plainUrlConfig } from './config.js';
import { apply, inject, name as pluginName } from '../../src/index.js';
import type { OmnaraService } from '../../src/service.js';

export const ORG_A = 'org_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const PROJ_A = 'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const APRF_A = 'aprf_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const AGT_A = 'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const AIN_A = 'ain_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const TRN_A = 'trn_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MCC_A = 'mcc_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const TCL_A = 'tcl_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const INT_A = 'int_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const ART_A = 'art_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MST_A = 'mst_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MST_B = 'mst_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const ACFG_A = 'acfg_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MDL_A = 'mdl_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MREV_A = 'mrev_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const PRC_A = 'prc_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const USER_A = 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const CREATED = '2026-01-01T00:00:00.000Z';
export const UPDATED = '2026-01-02T00:00:00.000Z';
export const PAT_E2E = 'omnara_pat_v1_E2eAccessToken1234567890';
export const ARTIFACT_DIGEST = `sha256:${'a'.repeat(64)}`;
export const ARTIFACT_TEXT = 'artifact body for e2e';
export const DEVICE_CODE_E2E = 'devcode_e2e_sentinel_9f8e7d6c5b4a';

const ID_ALPHABET_DIGITS = 'abcdefghij';

function validSuffix(sequence: number): string {
  const mapped = String(sequence).replace(
    /[0-9]/g,
    (digit) => ID_ALPHABET_DIGITS[Number(digit)] ?? 'a',
  );
  return mapped.padEnd(26, 'a').slice(0, 26);
}

export function buildAgentInputEvent(sequence: number, text: string) {
  return {
    id: `evt_${validSuffix(sequence)}`,
    org_id: ORG_A,
    project_id: PROJ_A,
    agent_id: AGT_A,
    agent_profile_id: null,
    parent_agent_id: null,
    root_agent_id: AGT_A,
    turn_id: TRN_A,
    turn_sequence: 1,
    is_opening_event: true,
    sequence,
    event_kind: 'agent_input',
    agent_input_id: AIN_A,
    input_kind: 'content',
    content_blocks: [{ type: 'text', text }],
    created_at: CREATED,
  };
}

export function buildModelOutputEvent(
  sequence: number,
  text: string,
  artifactId?: string,
) {
  return {
    id: `evt_${validSuffix(sequence + 100)}`,
    org_id: ORG_A,
    project_id: PROJ_A,
    agent_id: AGT_A,
    agent_profile_id: null,
    parent_agent_id: null,
    root_agent_id: AGT_A,
    turn_id: TRN_A,
    turn_sequence: 1,
    is_opening_event: false,
    sequence,
    event_kind: 'model_output',
    model_call_context_id: MCC_A,
    stop_reason: 'end_turn',
    content_blocks: [
      { type: 'text', text },
      ...(artifactId !== undefined ? [{ type: 'media_ref', artifact_id: artifactId }] : []),
    ],
    created_at: CREATED,
  };
}

export function buildToolCallUpdate(
  state:
    | 'awaiting_authorization'
    | 'awaiting_permission'
    | 'ready'
    | 'running'
    | 'waiting'
    | 'completed',
  interaction?: { id: string; interaction_kind: 'permission' | 'question'; state: string },
) {
  return {
    org_id: ORG_A,
    project_id: PROJ_A,
    tool_call_id: TCL_A,
    agent_id: AGT_A,
    agent_profile_id: null,
    parent_agent_id: null,
    root_agent_id: AGT_A,
    state,
    ...(interaction !== undefined ? { interaction_update: interaction } : {}),
  };
}

export function sseEventFrame(frame: unknown): string {
  return `data: ${JSON.stringify(frame)}\n\n`;
}

const AGENT = {
  id: AGT_A,
  org_id: ORG_A,
  project_id: PROJ_A,
  agent_profile_id: APRF_A,
  state: 'active',
  name: 'Builder',
  model: { provider_config: 'anthropic', name: 'claude-sonnet' },
  activity: {
    state: 'waiting_on_interaction',
    last_activity_at: UPDATED,
    open_interactions: { question_count: 1, permission_request_count: 2 },
    running_processes: { count: 1, process_ids: [PRC_A] },
    working_subagents: { count: 0, agent_ids: [] },
  },
  created_at: CREATED,
  updated_at: UPDATED,
};

const AGENT_CONFIG = {
  id: ACFG_A,
  org_id: ORG_A,
  project_id: PROJ_A,
  effective_definition_hash: 'sha256:abc',
  model: {
    provider_config: 'anthropic',
    name: 'claude-sonnet',
    provider_model_slug: 'claude-sonnet-4',
    configured_model_id: MDL_A,
    current_revision_id: MREV_A,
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
  },
  created_at: CREATED,
  compiled_definition: {
    instruction: 'Do the work',
    model: { configured_model_id: MDL_A },
  },
};

const AGENT_INPUT = {
  id: AIN_A,
  agent_id: AGT_A,
  state: 'received',
  delivery_mode: 'queued',
  input_kind: 'content',
  queued_at: CREATED,
  input_idempotency_key: 'server-echo',
};

function currentUser() {
  return {
    user: {
      id: USER_A,
      email: 'e2e@example.test',
      display_name: 'E2E User',
    },
    orgs: [{ id: ORG_A, name: 'E2E Org', role: 'owner', created_at: CREATED }],
  };
}

function storeFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: MST_A,
    project_id: PROJ_A,
    name: 'e2e-notes',
    description: 'Shared E2E notes',
    agent_access: 'read_write',
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

function interactionFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: INT_A,
    org_id: ORG_A,
    project_id: PROJ_A,
    agent_id: AGT_A,
    tool_call_id: TCL_A,
    tool_name: 'bash',
    agent_name: 'Builder',
    interaction_kind: 'permission',
    state: 'open',
    request: {
      title: 'Allow command?',
      context: [{ label: 'cwd', value: '/workspace' }],
      questions: [
        {
          prompt: 'Approve the command?',
          multiple: false,
          options: [
            { label: 'Allow', allows_text: false },
            { label: 'Deny', allows_text: true },
          ],
        },
      ],
    },
    created_at: CREATED,
    ...overrides,
  };
}

function artifactFixture() {
  return {
    id: ART_A,
    org_id: ORG_A,
    project_id: PROJ_A,
    agent_id: AGT_A,
    content_type: 'text/plain',
    filename: 'notes.txt',
    digest: ARTIFACT_DIGEST,
    size_bytes: Buffer.byteLength(ARTIFACT_TEXT),
    created_at: CREATED,
  };
}

export interface CredentialState {
  stored?: { value: string; source: string };
  resolveCalls: number;
  describeCalls: number;
  setCalls: number;
  unsetCalls: number;
  lastSetValue?: string;
}

export interface MountedPlugin {
  ctx: Context;
  fiber: Fiber;
  config: ConfigType;
  tools: Map<string, ToolDefinition>;
  credentials: {
    state: CredentialState;
    resolve: (ref: unknown) => Promise<{ value: string; source: string } | undefined>;
    describe: (ref: unknown) => Promise<{
      configured: boolean;
      source?: string;
      writable: boolean;
    }>;
    set: (ref: unknown, value: string) => Promise<void>;
    unset: (ref: unknown) => Promise<void>;
  };
  service: OmnaraService;
}

export interface MountOptions {
  apiBaseUrl: string;
  issuerUrl: string;
  allowInsecureHttp?: boolean;
  defaultOrgId?: string;
  defaultProjectId?: string;
  maxPollWaitMs?: number;
  defaultWaitTimeoutMs?: number;
  maxRenderTextChars?: number;
  maxResponseBytes?: number;
  streamIdleTtlMs?: number;
  stored?: { value: string; source: string };
}

export async function mountPluginWithCordis(options: MountOptions): Promise<MountedPlugin> {
  const ctx = new Context();
  const tools = new Map<string, ToolDefinition>();
  const state: CredentialState = {
    resolveCalls: 0,
    describeCalls: 0,
    setCalls: 0,
    unsetCalls: 0,
    ...(options.stored !== undefined ? { stored: options.stored } : {}),
  };
  const credentials = {
    state,
    resolve: async () => {
      state.resolveCalls += 1;
      return state.stored !== undefined ? { ...state.stored } : undefined;
    },
    describe: async () => {
      state.describeCalls += 1;
      return {
        configured: state.stored !== undefined,
        ...(state.stored !== undefined ? { source: state.stored.source } : {}),
        writable: true,
      };
    },
    set: async (_ref: unknown, value: string) => {
      state.setCalls += 1;
      state.lastSetValue = value;
      state.stored = { value, source: 'file' };
    },
    unset: async () => {
      state.unsetCalls += 1;
      state.stored = undefined;
    },
  };
  ctx.provide('tools', {
    register(tool: ToolDefinition): () => void {
      if (tools.has(tool.name)) throw new Error(`tool "${tool.name}" is already registered`);
      tools.set(tool.name, tool);
      return () => {
        if (tools.get(tool.name) === tool) tools.delete(tool.name);
      };
    },
  });
  ctx.provide('credentials', credentials);
  const rawConfig = {
    apiBaseUrl: options.apiBaseUrl,
    issuerUrl: options.issuerUrl,
    allowInsecureHttp: options.allowInsecureHttp ?? false,
    ...(options.defaultOrgId !== undefined ? { defaultOrgId: options.defaultOrgId } : {}),
    ...(options.defaultProjectId !== undefined ? { defaultProjectId: options.defaultProjectId } : {}),
    ...(options.maxPollWaitMs !== undefined ? { maxPollWaitMs: options.maxPollWaitMs } : {}),
    ...(options.defaultWaitTimeoutMs !== undefined
      ? { defaultWaitTimeoutMs: options.defaultWaitTimeoutMs }
      : {}),
    ...(options.maxRenderTextChars !== undefined
      ? { maxRenderTextChars: options.maxRenderTextChars }
      : {}),
    ...(options.maxResponseBytes !== undefined
      ? { maxResponseBytes: options.maxResponseBytes }
      : {}),
    ...(options.streamIdleTtlMs !== undefined ? { streamIdleTtlMs: options.streamIdleTtlMs } : {}),
  };
  const config = plainUrlConfig(Config(rawConfig) as unknown as LiveConfig);
  const plugin = { name: pluginName, inject, Config, apply };
  // Cordis validates and parses the raw config through the schema, producing
  // live volatile refs for the plugin; pass raw values rather than refs.
  const fiber = (await ctx.plugin(plugin as never, rawConfig as never)) as unknown as Fiber;
  const service = (ctx as unknown as { omnara: OmnaraService }).omnara;
  return { ctx, fiber, config, tools, credentials, service };
}

export interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  bodyText: string;
  bodyBuffer: Buffer;
}

export interface SseConnection {
  index: number;
  request: RecordedRequest;
  lastEventId: string | null;
  send(frame: unknown): void;
  end(): void;
  closed: Promise<void>;
}

export interface MockOmnaraServer {
  readonly origin: string;
  readonly apiBaseUrl: string;
  readonly deviceCode: string;
  requests: RecordedRequest[];
  sseConnections: SseConnection[];
  tokenApproved: boolean;
  start(): Promise<void>;
  close(): Promise<void>;
  approveToken(): void;
  waitForSseConnection(index: number, timeoutMs?: number): Promise<SseConnection>;
  memoryFileDigest(path: string): string;
  openSseConnections(): number;
  openSockets(): number;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function headerRecord(req: IncomingMessage): Record<string, string> {
  const output: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) output[name.toLowerCase()] = value.join(', ');
    else if (value !== undefined) output[name.toLowerCase()] = value;
  }
  return output;
}

export function createMockOmnaraServer(): MockOmnaraServer {
  let origin = '';
  const requests: RecordedRequest[] = [];
  const sseConnections: SseConnection[] = [];
  const sseWaiters = new Map<number, Array<() => void>>();
  const sockets = new Set<Socket>();
  const memoryFiles = new Map<string, { bytes: Buffer; digest: string }>();
  let storedStore = storeFixture();
  let tokenApproved = false;
  let openSseCount = 0;

  const digestOf = (bytes: Buffer): string =>
    `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const bodyBuffer = await readBody(req);
      const bodyText = bodyBuffer.toString('utf8');
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = url.pathname;
      const method = req.method ?? 'GET';
      const headers = headerRecord(req);
      const recorded: RecordedRequest = {
        method,
        path,
        query: url.searchParams,
        headers,
        bodyText,
        bodyBuffer,
      };
      requests.push(recorded);

      const json = (
        status: number,
        body: unknown,
        extraHeaders: Record<string, string> = {},
      ): void => {
        res.writeHead(status, {
          'content-type': 'application/json',
          connection: 'close',
          ...extraHeaders,
        });
        res.end(JSON.stringify(body));
      };
      const noContent = (): void => {
        res.writeHead(204, { connection: 'close' });
        res.end();
      };
      const apiPrefix = `/v1/orgs/${ORG_A}/projects/${PROJ_A}`;

      // Every /v1/** route (including /v1/me) requires the lifecycle bearer
      // token; only OAuth discovery/device/token routes are unauthenticated.
      if (path === '/v1' || path.startsWith('/v1/')) {
        if (headers.authorization !== `Bearer ${PAT_E2E}`) {
          json(401, { error: 'missing or invalid bearer token', code: 'unauthorized' });
          return;
        }
      }

      // OAuth discovery + device flow.
      if (method === 'GET' && path === '/.well-known/oauth-authorization-server') {
        json(200, {
          issuer: origin,
          device_authorization_endpoint: `${origin}/oauth/device_authorization`,
          token_endpoint: `${origin}/oauth/token`,
          grant_types_supported: ['urn:ietf:params:oauth:grant-type:device_code'],
          token_endpoint_auth_methods_supported: ['none'],
        });
        return;
      }
      if (method === 'POST' && path === '/oauth/device_authorization') {
        json(200, {
          device_code: DEVICE_CODE_E2E,
          user_code: 'E2E-CODE',
          verification_uri: `${origin}/device?user_code=E2E-CODE`,
          verification_uri_complete: `${origin}/device?user_code=E2E-CODE&complete=1`,
          expires_in: 600,
          interval: 1,
        });
        return;
      }
      if (method === 'POST' && path === '/oauth/token') {
        const form = new URLSearchParams(bodyText);
        if (form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:device_code') {
          json(400, { error: 'unsupported_grant_type' });
          return;
        }
        if (form.get('device_code') !== DEVICE_CODE_E2E || form.get('client_id') !== 'omnara-cli') {
          json(400, { error: 'invalid_grant' });
          return;
        }
        if (!tokenApproved) {
          json(400, { error: 'authorization_pending', error_description: 'pending approval' });
          return;
        }
        json(200, { access_token: PAT_E2E, token_type: 'Bearer' });
        return;
      }
      if (method === 'GET' && path === '/v1/me') {
        json(200, currentUser());
        return;
      }

      // Agent event stream (SSE) must be matched before the saved-event list route.
      if (method === 'GET' && path === `${apiPrefix}/agents/${AGT_A}/events/stream`) {
        const index = sseConnections.length;
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        });
        res.flushHeaders();
        const closed = new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            resolve();
          };
          req.on('close', finish);
          res.on('close', finish);
        });
        openSseCount += 1;
        void closed.then(() => {
          openSseCount -= 1;
        });
        const connection: SseConnection = {
          index,
          request: recorded,
          lastEventId: headers['last-event-id'] ?? null,
          send(frame: unknown) {
            const text = typeof frame === 'string' ? frame : sseEventFrame(frame);
            if (!res.writableEnded) res.write(text);
          },
          end() {
            if (!res.writableEnded) res.end();
          },
          closed,
        };
        sseConnections.push(connection);
        for (const waiter of sseWaiters.get(index) ?? []) waiter();
        sseWaiters.delete(index);
        return;
      }

      if (method === 'POST' && path === `${apiPrefix}/agents`) {
        json(201, {
          agent: AGENT,
          agent_config: AGENT_CONFIG,
          machine_bindings: [],
          agent_input: AGENT_INPUT,
        });
        return;
      }
      if (method === 'POST' && path === `${apiPrefix}/agents/${AGT_A}/inputs`) {
        const body = JSON.parse(bodyText || '{}') as { delivery_mode?: string };
        json(201, {
          agent_input: {
            ...AGENT_INPUT,
            delivery_mode: body.delivery_mode ?? 'queued',
          },
        });
        return;
      }
      if (method === 'GET' && path === `${apiPrefix}/agents/${AGT_A}/events`) {
        // The watch-start baseline lookup (before_sequence=0&limit=1) runs
        // before the SSE events below are streamed, so no history is replayed.
        if (
          url.searchParams.get('before_sequence') === '0' &&
          url.searchParams.get('limit') === '1'
        ) {
          json(200, {
            data: [],
            next_after_sequence: 0,
            next_before_sequence: null,
            has_more: false,
          });
          return;
        }
        json(200, {
          data: [
            buildAgentInputEvent(1, 'Event one'),
            buildModelOutputEvent(2, 'Event two', ART_A),
          ],
          next_after_sequence: 2,
          next_before_sequence: null,
          has_more: false,
        });
        return;
      }
      if (
        method === 'POST' &&
        path === `${apiPrefix}/agents/${AGT_A}/interactions/${INT_A}/resolve`
      ) {
        json(
          200,
          interactionFixture({
            state: 'resolved',
            resolution: { answers: [{ option_indices: [0] }] },
            resolved_at: UPDATED,
          }),
        );
        return;
      }
      if (
        method === 'GET' &&
        path === `${apiPrefix}/agents/${AGT_A}/artifacts/${ART_A}`
      ) {
        json(200, artifactFixture());
        return;
      }
      if (
        method === 'GET' &&
        path === `${apiPrefix}/agents/${AGT_A}/artifacts/${ART_A}/content`
      ) {
        const bytes = Buffer.from(ARTIFACT_TEXT, 'utf8');
        res.writeHead(200, {
          'content-type': 'text/plain; charset=UTF-8',
          'X-Omnara-File-Digest': ARTIFACT_DIGEST,
          'content-length': String(bytes.length),
          connection: 'close',
        });
        res.end(bytes);
        return;
      }
      if (method === 'POST' && path === `${apiPrefix}/agents/${AGT_A}/archive`) {
        json(200, {
          agent: { ...AGENT, state: 'archived', archived_at: UPDATED },
        });
        return;
      }

      // Memory stores.
      if (method === 'GET' && path === `${apiPrefix}/memory-stores`) {
        json(200, { data: [storedStore], next_cursor: null });
        return;
      }
      if (method === 'POST' && path === `${apiPrefix}/memory-stores`) {
        const body = JSON.parse(bodyText || '{}') as {
          name?: string;
          description?: string;
          agent_access?: string;
        };
        json(
          201,
          storeFixture({
            id: MST_B,
            name: body.name ?? 'store',
            description: body.description ?? '',
            agent_access: body.agent_access ?? 'read_write',
          }),
        );
        return;
      }
      if (method === 'GET' && path === `${apiPrefix}/memory-stores/${MST_A}`) {
        json(200, storedStore);
        return;
      }
      if (method === 'PATCH' && path === `${apiPrefix}/memory-stores/${MST_A}`) {
        const body = JSON.parse(bodyText || '{}') as {
          description?: string;
          agent_access?: string;
        };
        storedStore = {
          ...storedStore,
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.agent_access !== undefined ? { agent_access: body.agent_access } : {}),
          updated_at: UPDATED,
        };
        json(200, storedStore);
        return;
      }
      if (method === 'DELETE' && path === `${apiPrefix}/memory-stores/${MST_A}`) {
        noContent();
        return;
      }

      // Memory files.
      if (method === 'GET' && path === `${apiPrefix}/memory-stores/${MST_A}/files`) {
        json(200, {
          data: [...memoryFiles.entries()].map(([filePath, entry]) => ({
            path: filePath,
            type: 'file',
            size_bytes: entry.bytes.length,
            modified_at: UPDATED,
          })),
          next_cursor: null,
        });
        return;
      }
      if (method === 'PUT' && path === `${apiPrefix}/memory-stores/${MST_A}/file`) {
        const filePath = url.searchParams.get('path') ?? '';
        const bytes = bodyBuffer;
        const digest = digestOf(bytes);
        memoryFiles.set(filePath, { bytes, digest });
        json(200, { path: filePath, digest });
        return;
      }
      if (method === 'GET' && path === `${apiPrefix}/memory-stores/${MST_A}/file`) {
        const filePath = url.searchParams.get('path') ?? '';
        const entry = memoryFiles.get(filePath);
        if (entry === undefined) {
          json(404, { error: 'memory file not found', code: 'not_found' });
          return;
        }
        res.writeHead(200, {
          'content-type': 'text/plain; charset=UTF-8',
          'X-Omnara-File-Digest': entry.digest,
          'content-length': String(entry.bytes.length),
          connection: 'close',
        });
        res.end(entry.bytes);
        return;
      }
      if (method === 'DELETE' && path === `${apiPrefix}/memory-stores/${MST_A}/file`) {
        const filePath = url.searchParams.get('path') ?? '';
        const expected = url.searchParams.get('expected_digest');
        const entry = memoryFiles.get(filePath);
        if (entry === undefined) {
          json(404, { error: 'memory file not found', code: 'not_found' });
          return;
        }
        if (expected !== entry.digest) {
          json(409, {
            error: 'expected digest does not match current file digest',
            code: 'digest_mismatch',
          });
          return;
        }
        memoryFiles.delete(filePath);
        noContent();
        return;
      }

      json(404, { error: `unexpected mock route ${method} ${path}`, code: 'not_found' });
    })().catch((error: unknown) => {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json', connection: 'close' });
      }
      res.end(JSON.stringify({ error: String(error) }));
    });
  });

  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  return {
    get origin() {
      return origin;
    },
    get apiBaseUrl() {
      return `${origin}/v1`;
    },
    deviceCode: DEVICE_CODE_E2E,
    requests,
    sseConnections,
    get tokenApproved() {
      return tokenApproved;
    },
    set tokenApproved(value: boolean) {
      tokenApproved = value;
    },
    async start() {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          server.off('error', reject);
          resolve();
        });
      });
      const address = server.address();
      if (address === null || typeof address === 'string') {
        throw new Error('mock server did not bind a TCP port');
      }
      origin = `http://127.0.0.1:${address.port}`;
    },
    async close() {
      server.closeAllConnections();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
    approveToken() {
      tokenApproved = true;
    },
    async waitForSseConnection(index: number, timeoutMs = 2_000): Promise<SseConnection> {
      const existing = sseConnections[index];
      if (existing !== undefined) return existing;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`timed out waiting for SSE connection ${index}`));
        }, timeoutMs);
        const waiter = () => {
          clearTimeout(timer);
          resolve();
        };
        const list = sseWaiters.get(index) ?? [];
        list.push(waiter);
        sseWaiters.set(index, list);
      });
      const connection = sseConnections[index];
      if (connection === undefined) throw new Error(`missing SSE connection ${index}`);
      return connection;
    },
    memoryFileDigest(path: string): string {
      const entry = memoryFiles.get(path);
      if (entry === undefined) throw new Error(`missing memory file ${path}`);
      return entry.digest;
    },
    openSseConnections(): number {
      return openSseCount;
    },
    openSockets(): number {
      return sockets.size;
    },
  };
}
