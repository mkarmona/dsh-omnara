import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets, registerEphemeralSecret } from '../src/redact.js';
import {
  AGT,
  AIN,
  APRF,
  ART,
  ARTIFACT_PAYLOAD,
  ALL_PAYLOAD_TEXT,
  ALL_SECRET_TEXT,
  ALL_SENTINELS,
  DEVICE_FUZZ,
  DIGEST,
  INT,
  MEMORY_PAYLOAD,
  MST,
  ORG,
  ORG_FUZZ,
  PAT_FUZZ,
  PROJ,
  TRN,
  UPDATED,
  agentInputFixture,
  agentFixture,
  agentsPage,
  artifactFixture,
  assertNoSentinels,
  assertResultClean,
  createAllToolsHarness,
  createFuzzContext,
  createScriptedFetch,
  currentUserFixture,
  eventsPage,
  findSentinels,
  getAgentResponse,
  interactionListResponse,
  interactionResolveResponse,
  jsonResponse,
  launchAgentResponse,
  machinesPage,
  memoryFilesListResponse,
  memoryStoreFixture,
  memoryStoreListResponse,
  modelOutputEvent,
  poisonedErrorHeaders,
  poisonedErrorResponse,
  poolsPage,
  profilesPage,
  projectsPage,
  renderedText,
  subagentsPage,
  sseResponse,
  textResponse,
  turnEventsPage,
  turnsPage,
  usageFixture,
} from './helpers/fuzz.js';
import { execFor } from './helpers/omnara-tools.js';

afterEach(() => {
  vi.restoreAllMocks();
  clearEphemeralSecrets();
});

function toolOf(harness: { byName: Map<string, ToolDefinition> }, name: string): ToolDefinition {
  const tool = harness.byName.get(name);
  if (tool === undefined) throw new Error(`missing tool ${name}`);
  return tool;
}

async function executeAndAssertClean(
  harness: { byName: Map<string, ToolDefinition> },
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const tool = toolOf(harness, name);
  const result = await tool.execute(args, execFor());
  assertResultClean(tool, args, result);
  return result;
}

async function captureError(
  harness: { byName: Map<string, ToolDefinition> },
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const tool = toolOf(harness, name);
  try {
    await tool.execute(args, execFor());
  } catch (error) {
    return error;
  }
  throw new Error(`${name} was expected to reject`);
}

function assertErrorClean(error: unknown, label: string): void {
  expect(error, label).toBeInstanceOf(Error);
  const err = error as Error & { code?: unknown; cause?: unknown; status?: unknown };
  assertNoSentinels(error, label);
  assertNoSentinels(err.message, `${label} message`);
  assertNoSentinels(err.code, `${label} code`);
  assertNoSentinels(err.cause, `${label} cause`);
  assertNoSentinels(err.name, `${label} name`);
}

const OAUTH_METADATA = {
  issuer: 'https://app.omnara.com',
  device_authorization_endpoint: 'https://app.omnara.com/oauth/device_authorization',
  token_endpoint: 'https://app.omnara.com/oauth/token',
  grant_types_supported: ['urn:ietf:params:oauth:grant-type:device_code'],
  token_endpoint_auth_methods_supported: ['none'],
};

function sseFrame(frame: unknown): string {
  return `data: ${JSON.stringify(frame)}\n\n`;
}

describe('Batch 5 secret-leak fuzz: sentinel scanner sanity', () => {
  it('flags raw sentinel echoes in values, errors, codes, and causes (mutation sanity)', () => {
    for (const sentinel of ALL_SENTINELS) {
      expect(() => assertNoSentinels(`raw ${sentinel}`, 'raw text')).toThrow(/leaked sentinel/);
      expect(() => assertNoSentinels({ nested: [{ value: `x ${sentinel}` }] }, 'nested')).toThrow(
        /leaked sentinel/,
      );
    }
    expect(() =>
      assertNoSentinels(new Error(`failure ${PAT_FUZZ}`), 'error message'),
    ).toThrow(/leaked sentinel/);
    expect(() =>
      assertNoSentinels(
        Object.assign(new Error('safe'), {
          code: ORG_FUZZ,
          cause: new Error(`cause ${DEVICE_FUZZ}`),
        }),
        'error code/cause',
      ),
    ).toThrow(/leaked sentinel/);
    expect(findSentinels({ ok: 'clean value' })).toEqual([]);
    expect(
      findSentinels({ leaked: `${PAT_FUZZ} and ${MEMORY_PAYLOAD}` }, [PAT_FUZZ, MEMORY_PAYLOAD]),
    ).toEqual([PAT_FUZZ, MEMORY_PAYLOAD]);
  });
});

describe('Batch 5 secret-leak fuzz: auth family', () => {
  it('redacts poisoned login_start fields and registrations through the real device auth flow', async () => {
    const { fetchImpl } = createScriptedFetch((request) => {
      const path = new URL(request.url).pathname;
      if (path === '/.well-known/oauth-authorization-server') {
        return jsonResponse(OAUTH_METADATA);
      }
      if (path === '/oauth/device_authorization') {
        return jsonResponse({
          device_code: DEVICE_FUZZ,
          user_code: `Code ${PAT_FUZZ}`,
          verification_uri: `https://app.omnara.com/device?o=${ORG_FUZZ}`,
          verification_uri_complete: `https://app.omnara.com/device?p=${PAT_FUZZ}&o=${ORG_FUZZ}&d=${DEVICE_FUZZ}`,
          expires_in: 600,
          interval: 1,
        });
      }
      return jsonResponse({ error: 'unexpected' }, 404);
    });
    const harness = createAllToolsHarness({ deps: { fetch: fetchImpl } });
    try {
      const result = (await executeAndAssertClean(harness, 'omnara_login_start', {})) as Record<
        string,
        unknown
      >;
      expect(JSON.stringify(result)).toContain('[REDACTED]');
      expect(JSON.stringify(result)).not.toContain(PAT_FUZZ);
      expect(JSON.stringify(result)).not.toContain(ORG_FUZZ);
      expect(JSON.stringify(result)).not.toContain(DEVICE_FUZZ);
    } finally {
      harness.dispose();
    }
  });

  it('redacts auth status success, 401/403 outcomes, 500 errors, and logout failures', async () => {
    const ctx = await createFuzzContext();
    try {
      ctx.setHandler(() => jsonResponse(currentUserFixture()));
      const status = (await executeAndAssertClean(ctx.harness, 'omnara_auth_status', {})) as Record<
        string,
        unknown
      >;
      expect(status.authenticated).toBe(true);
      expect(JSON.stringify(status)).toContain('[REDACTED]');

      ctx.setHandler(() => poisonedErrorResponse(401));
      const unauthorized = (await executeAndAssertClean(
        ctx.harness,
        'omnara_auth_status',
        {},
      )) as Record<string, unknown>;
      expect(unauthorized).toMatchObject({
        authenticated: false,
        reason: 'expired_or_revoked',
      });

      ctx.setHandler(() => poisonedErrorResponse(403));
      const forbidden = (await executeAndAssertClean(
        ctx.harness,
        'omnara_auth_status',
        {},
      )) as Record<string, unknown>;
      expect(forbidden).toMatchObject({ authenticated: true, principalKind: 'org_key_or_restricted' });

      ctx.setHandler(() => poisonedErrorResponse(500));
      const serverError = await captureError(ctx.harness, 'omnara_auth_status', {});
      assertErrorClean(serverError, 'auth_status 500');
      expect((serverError as { code?: string }).code).toBe('[REDACTED]');

      ctx.setHandler(() =>
        textResponse(`not-json ${ALL_SECRET_TEXT}`, 200, {
          'content-type': 'application/json',
          ...poisonedErrorHeaders(),
        }),
      );
      const malformed = await captureError(ctx.harness, 'omnara_auth_status', {});
      assertErrorClean(malformed, 'auth_status malformed JSON');

      ctx.harness.fake.spies.unset.mockRejectedValueOnce(
        new Error(`unset failed ${ALL_SECRET_TEXT}`),
      );
      const logoutError = await captureError(ctx.harness, 'omnara_logout', {});
      assertErrorClean(logoutError, 'logout failure');

      const logout = await executeAndAssertClean(ctx.harness, 'omnara_logout', {});
      expect(logout).toMatchObject({ status: 'logged_out' });
    } finally {
      ctx.dispose();
    }
  });

  it('redacts poisoned OAuth discovery/device errors and malformed device responses', async () => {
    let mode: 'ok' | 'metadata401' | 'device401' | 'deviceMalformed' | 'deviceSchemaInvalid' = 'ok';
    const { fetchImpl } = createScriptedFetch((request) => {
      const path = new URL(request.url).pathname;
      if (path === '/.well-known/oauth-authorization-server') {
        if (mode === 'metadata401') return poisonedErrorResponse(401);
        return jsonResponse(OAUTH_METADATA);
      }
      if (path === '/oauth/device_authorization') {
        if (mode === 'device401') return poisonedErrorResponse(401);
        if (mode === 'deviceMalformed') {
          return textResponse(`bad-json ${ALL_SECRET_TEXT}`, 200, {
            'content-type': 'application/json',
            ...poisonedErrorHeaders(),
          });
        }
        if (mode === 'deviceSchemaInvalid') {
          return jsonResponse(
            {
              device_code: PAT_FUZZ,
              user_code: ORG_FUZZ,
              verification_uri: DEVICE_FUZZ,
              verification_uri_complete: PAT_FUZZ,
              expires_in: ORG_FUZZ,
              interval: DEVICE_FUZZ,
            },
            200,
            poisonedErrorHeaders(),
          );
        }
        return jsonResponse({
          device_code: DEVICE_FUZZ,
          user_code: 'CODE',
          verification_uri: 'https://app.omnara.com/device',
          verification_uri_complete: 'https://app.omnara.com/device?c=1',
          expires_in: 600,
          interval: 1,
        });
      }
      return jsonResponse({ error: 'unexpected' }, 404);
    });
    const harness = createAllToolsHarness({ deps: { fetch: fetchImpl } });
    try {
      // Register DEVICE_FUZZ as an ephemeral secret through the real production path.
      await executeAndAssertClean(harness, 'omnara_login_start', {});
      for (const nextMode of [
        'metadata401',
        'device401',
        'deviceMalformed',
        'deviceSchemaInvalid',
      ] as const) {
        mode = nextMode;
        const error = await captureError(harness, 'omnara_login_start', {});
        assertErrorClean(error, `login_start ${nextMode}`);
      }
    } finally {
      harness.dispose();
    }
  });

  it('redacts login_poll pending, access_denied, 500, authenticated, and credential-store failures', async () => {
    // Pending poll (bounded window aborts before the interval sleep finishes).
    {
      const ctx = await createFuzzContext();
      try {
        ctx.setHandler(() =>
          jsonResponse(
            { error: 'authorization_pending', error_description: ALL_SECRET_TEXT },
            400,
            poisonedErrorHeaders(),
          ),
        );
        const pending = (await executeAndAssertClean(ctx.harness, 'omnara_login_poll', {
          loginSessionId: ctx.loginSessionId,
        })) as Record<string, unknown>;
        expect(pending.status).toBe('pending');
      } finally {
        ctx.dispose();
      }
    }
    // Access denied terminal outcome.
    {
      const ctx = await createFuzzContext({ config: Config({
        defaultOrgId: ORG,
        defaultProjectId: PROJ,
        maxPollWaitMs: 5_000,
        defaultWaitTimeoutMs: 1_200,
      }) });
      try {
        ctx.setHandler(() =>
          jsonResponse(
            { error: 'access_denied', error_description: ALL_SECRET_TEXT },
            400,
            poisonedErrorHeaders(),
          ),
        );
        const denied = (await executeAndAssertClean(ctx.harness, 'omnara_login_poll', {
          loginSessionId: ctx.loginSessionId,
        })) as Record<string, unknown>;
        expect(denied.status).toBe('access_denied');
      } finally {
        ctx.dispose();
      }
    }
    // 500 token endpoint body/headers/code with sentinels.
    {
      const ctx = await createFuzzContext({ config: Config({
        defaultOrgId: ORG,
        defaultProjectId: PROJ,
        maxPollWaitMs: 5_000,
        defaultWaitTimeoutMs: 1_200,
      }) });
      try {
        ctx.setHandler(() => poisonedErrorResponse(500));
        const error = await captureError(ctx.harness, 'omnara_login_poll', {
          loginSessionId: ctx.loginSessionId,
        });
        assertErrorClean(error, 'login_poll 500');
        expect((error as { code?: string }).code).toBe('[REDACTED]');
      } finally {
        ctx.dispose();
      }
    }
    // Successful token + poisoned /me profile.
    {
      const ctx = await createFuzzContext({ config: Config({
        defaultOrgId: ORG,
        defaultProjectId: PROJ,
        maxPollWaitMs: 5_000,
        defaultWaitTimeoutMs: 1_200,
      }) });
      try {
        ctx.setHandler((request) => {
          const path = new URL(request.url).pathname;
          if (path === '/oauth/token') {
            return jsonResponse(
              { access_token: PAT_FUZZ, token_type: 'Bearer' },
              200,
              poisonedErrorHeaders(),
            );
          }
          if (path === '/v1/me') return jsonResponse(currentUserFixture());
          return jsonResponse({ error: 'unexpected' }, 404);
        });
        const authenticated = (await executeAndAssertClean(
          ctx.harness,
          'omnara_login_poll',
          { loginSessionId: ctx.loginSessionId },
        )) as Record<string, unknown>;
        expect(authenticated.status).toBe('authenticated');
        expect(ctx.harness.fake.spies.set).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(authenticated)).toContain('[REDACTED]');
      } finally {
        ctx.dispose();
      }
    }
    // Credential storage failure carries a redacted cause.
    {
      const ctx = await createFuzzContext({ config: Config({
        defaultOrgId: ORG,
        defaultProjectId: PROJ,
        maxPollWaitMs: 5_000,
        defaultWaitTimeoutMs: 1_200,
      }) });
      try {
        ctx.setHandler((request) => {
          const path = new URL(request.url).pathname;
          if (path === '/oauth/token') {
            return jsonResponse({ access_token: PAT_FUZZ, token_type: 'Bearer' });
          }
          return jsonResponse({ error: 'unexpected' }, 404);
        });
        ctx.harness.fake.spies.set.mockRejectedValueOnce(
          new Error(`store failed ${ALL_SECRET_TEXT}`),
        );
        const error = await captureError(ctx.harness, 'omnara_login_poll', {
          loginSessionId: ctx.loginSessionId,
        });
        assertErrorClean(error, 'login_poll credential store failure');
        expect((error as Error).name).toBe('OmnaraAuthError');
        expect((error as { code?: string }).code).toBe('credential_store_failed');
        expect((error as { cause?: unknown }).cause).toBeInstanceOf(Error);
        expect((error as Error).message).toContain('[REDACTED]');
      } finally {
        ctx.dispose();
      }
    }
  });
});

describe('Batch 5 secret-leak fuzz: agent and project routes', () => {
  it('redacts poisoned agent/project success responses, renders, and presenters', async () => {
    const ctx = await createFuzzContext();
    try {
      ctx.setHandler((request) => {
        const url = new URL(request.url);
        const method = request.method;
        const path = url.pathname;
        const api = `/v1/orgs/${ORG}/projects/${PROJ}`;
        if (method === 'GET' && path === '/v1/me') return jsonResponse(currentUserFixture());
        if (method === 'GET' && path === `/v1/orgs/${ORG}/projects`) return jsonResponse(projectsPage());
        if (method === 'GET' && path === `/v1/orgs/${ORG}/machine-pools`) return jsonResponse(poolsPage());
        if (method === 'GET' && path === `${api}/agent-profiles`) return jsonResponse(profilesPage());
        if (method === 'GET' && path === `${api}/machines`) return jsonResponse(machinesPage());
        if (method === 'GET' && path === `${api}/agents`) return jsonResponse(agentsPage());
        if (method === 'GET' && path === `${api}/agents/${AGT}/subagents`) {
          return jsonResponse(subagentsPage());
        }
        if (method === 'GET' && path === `${api}/agents/${AGT}`) return jsonResponse(getAgentResponse());
        if (method === 'GET' && path === `${api}/agents/${AGT}/usage`) return jsonResponse(usageFixture());
        if (method === 'POST' && path === `${api}/agents`) return jsonResponse(launchAgentResponse(), 201);
        if (method === 'POST' && path === `${api}/agents/${AGT}/inputs`) {
          return jsonResponse({ agent_input: agentInputFixture() }, 201);
        }
        if (method === 'POST' && path === `${api}/agents/${AGT}/cancel`) {
          return jsonResponse({ event: null, runtime_cancel_requested: true, affected: true });
        }
        if (method === 'POST' && path === `${api}/agents/${AGT}/inputs/${AIN}/cancel`) {
          return jsonResponse({ ok: true });
        }
        if (method === 'POST' && path === `${api}/agents/${AGT}/archive`) {
          return jsonResponse({
            agent: agentFixture({ state: 'archived', archived_at: UPDATED }),
          });
        }
        return jsonResponse({ error: `unexpected ${method} ${path}` }, 404);
      });

      const projects = (await executeAndAssertClean(
        ctx.harness,
        'omnara_list_projects',
        {},
      )) as Record<string, unknown>;
      expect(JSON.stringify(projects)).toContain('[REDACTED]');

      for (const resource of ['machine_pools', 'agent_profiles', 'machines'] as const) {
        const result = (await executeAndAssertClean(ctx.harness, 'omnara_list_resources', {
          resource,
        })) as Record<string, unknown>;
        expect(JSON.stringify(result)).toContain('[REDACTED]');
      }

      const agents = (await executeAndAssertClean(
        ctx.harness,
        'omnara_list_agents',
        {},
      )) as Record<string, unknown>;
      expect(JSON.stringify(agents)).toContain('[REDACTED]');

      const subagents = (await executeAndAssertClean(ctx.harness, 'omnara_list_agents', {
        parentAgentId: AGT,
      })) as Record<string, unknown>;
      expect(subagents.scope).toBe('subagents');
      expect(JSON.stringify(subagents)).toContain('[REDACTED]');

      const agent = (await executeAndAssertClean(ctx.harness, 'omnara_get_agent', {
        agentId: AGT,
        includeUsage: true,
      })) as Record<string, unknown>;
      expect(JSON.stringify(agent)).toContain('[REDACTED]');

      const launch = (await executeAndAssertClean(ctx.harness, 'omnara_launch_agent', {
        profile: APRF,
        name: `N ${PAT_FUZZ}`,
        message: `M ${ORG_FUZZ}`,
        idempotencyKey: `key-${ORG_FUZZ}-${DEVICE_FUZZ}`,
      })) as Record<string, unknown>;
      expect(JSON.stringify(launch)).toContain('[REDACTED]');

      const sent = (await executeAndAssertClean(ctx.harness, 'omnara_send_message', {
        agentId: AGT,
        message: `Hello ${PAT_FUZZ} ${ORG_FUZZ} ${DEVICE_FUZZ}`,
        idempotencyKey: `send-${PAT_FUZZ}-${DEVICE_FUZZ}`,
      })) as Record<string, unknown>;
      expect(JSON.stringify(sent)).toContain('[REDACTED]');

      const cancelled = (await executeAndAssertClean(ctx.harness, 'omnara_cancel_agent', {
        agentId: AGT,
      })) as Record<string, unknown>;
      expect(cancelled).toMatchObject({ target: 'agent', runtimeCancelRequested: true });

      const cancelledInput = (await executeAndAssertClean(ctx.harness, 'omnara_cancel_agent', {
        agentId: AGT,
        inputId: AIN,
      })) as Record<string, unknown>;
      expect(cancelledInput).toMatchObject({ target: 'backlog_input', ok: true });

      const archived = (await executeAndAssertClean(ctx.harness, 'omnara_archive_agent', {
        agentId: AGT,
      })) as Record<string, unknown>;
      expect(JSON.stringify(archived)).toContain('[REDACTED]');
    } finally {
      ctx.dispose();
    }
  });
});

describe('Batch 5 secret-leak fuzz: timeline, watch, wait, and SSE', () => {
  it('redacts poisoned timeline events, turns, and turn events across views', async () => {
    const ctx = await createFuzzContext();
    try {
      ctx.setHandler((request) => {
        const path = new URL(request.url).pathname;
        const api = `/v1/orgs/${ORG}/projects/${PROJ}/agents/${AGT}`;
        if (path === `${api}/events`) return jsonResponse(eventsPage());
        if (path === `${api}/turns`) return jsonResponse(turnsPage());
        if (path === `${api}/turns/${TRN}/events`) return jsonResponse(turnEventsPage());
        return jsonResponse({ error: `unexpected ${path}` }, 404);
      });
      const events = (await executeAndAssertClean(ctx.harness, 'omnara_read_timeline', {
        agentId: AGT,
      })) as { events: Array<Record<string, unknown>> };
      expect(events.events.length).toBe(3);
      for (const event of events.events) {
        expect(event.text).toContain('[REDACTED]');
      }
      const eventsRender = renderedText(
        toolOf(ctx.harness, 'omnara_read_timeline'),
        { agentId: AGT },
        events,
      );
      expect(eventsRender).toContain('[REDACTED]');
      for (const sentinel of ALL_SENTINELS) expect(eventsRender).not.toContain(sentinel);
      const turns = (await executeAndAssertClean(ctx.harness, 'omnara_read_timeline', {
        agentId: AGT,
        view: 'turns',
      })) as Record<string, unknown>;
      expect(JSON.stringify(turns)).toContain('[REDACTED]');
      const turnEvents = (await executeAndAssertClean(ctx.harness, 'omnara_read_timeline', {
        agentId: AGT,
        view: 'turn_events',
        turnId: TRN,
      })) as Record<string, unknown>;
      expect(JSON.stringify(turnEvents)).toContain('[REDACTED]');
    } finally {
      ctx.dispose();
    }
  });

  it('never leaks a secret-bearing contains needle across errors, renders, and presenters', async () => {
    const ctx = await createFuzzContext();
    try {
      ctx.setHandler((request) => {
        const path = new URL(request.url).pathname;
        const api = `/v1/orgs/${ORG}/projects/${PROJ}/agents/${AGT}`;
        if (path === `${api}/events`) return jsonResponse(eventsPage());
        if (path === `${api}/turns/${TRN}/events`) return jsonResponse(turnEventsPage());
        return jsonResponse({ error: `unexpected ${path}` }, 404);
      });

      // A raw secret as the needle never matches an already-redacted event and
      // never appears in the result, render, presentCall, or presentResult.
      const oracleArgs = { agentId: AGT, view: 'messages', contains: PAT_FUZZ };
      const oracle = (await executeAndAssertClean(
        ctx.harness,
        'omnara_read_timeline',
        oracleArgs,
      )) as { events: unknown[] };
      expect(oracle.events).toEqual([]);
      const oracleRender = renderedText(
        toolOf(ctx.harness, 'omnara_read_timeline'),
        oracleArgs,
        oracle,
      );
      expect(oracleRender).toContain(
        'Filter: eventKinds: agent_input, model_output; contains: "[REDACTED]"',
      );
      expect(oracleRender).not.toContain(PAT_FUZZ);
      for (const sentinel of ALL_SENTINELS) expect(oracleRender).not.toContain(sentinel);

      // A bearer-bearing needle is echoed redacted before clipping.
      const bearerArgs = {
        agentId: AGT,
        view: 'messages',
        contains: `Bearer ${PAT_FUZZ} ${ORG_FUZZ}`,
      };
      const bearerRender = renderedText(
        toolOf(ctx.harness, 'omnara_read_timeline'),
        bearerArgs,
        (await executeAndAssertClean(ctx.harness, 'omnara_read_timeline', bearerArgs)) as Record<
          string,
          unknown
        >,
      );
      expect(bearerRender).toContain('contains: "Bearer [REDACTED] [REDACTED]"');
      for (const sentinel of ALL_SENTINELS) expect(bearerRender).not.toContain(sentinel);

      // A valid match still echoes the redacted filter summary and events.
      const matchArgs = { agentId: AGT, view: 'messages', contains: 'Output' };
      const matched = (await executeAndAssertClean(
        ctx.harness,
        'omnara_read_timeline',
        matchArgs,
      )) as { events: Array<Record<string, unknown>> };
      expect(matched.events).toHaveLength(1);
      const matchedRender = renderedText(
        toolOf(ctx.harness, 'omnara_read_timeline'),
        matchArgs,
        matched,
      );
      expect(matchedRender).toContain(
        'Filter: eventKinds: agent_input, model_output; contains: "Output"',
      );
      for (const sentinel of ALL_SENTINELS) expect(matchedRender).not.toContain(sentinel);

      // Turn-events filtered scans stay clean too.
      const turnArgs = {
        agentId: AGT,
        view: 'turn_events',
        turnId: TRN,
        contains: 'Turn output',
      };
      await executeAndAssertClean(ctx.harness, 'omnara_read_timeline', turnArgs);

      // Rejected secret-bearing needles never echo the raw value in errors.
      for (const contains of [
        `${'x'.repeat(190)} ${PAT_FUZZ}`,
        `${PAT_FUZZ} ${'y'.repeat(200)}`,
      ]) {
        const error = await captureError(ctx.harness, 'omnara_read_timeline', {
          agentId: AGT,
          view: 'events',
          contains,
        });
        assertErrorClean(error, 'oversized contains error');
        expect((error as { name?: string }).name).toBe('OmnaraInvalidArgumentError');
        expect((error as { code?: string }).code).toBe('omnara_invalid_argument');
        expect((error as Error).message).not.toContain(PAT_FUZZ);
      }
      const badKinds = await captureError(ctx.harness, 'omnara_read_timeline', {
        agentId: AGT,
        view: 'events',
        eventKinds: [PAT_FUZZ],
      });
      assertErrorClean(badKinds, 'unknown eventKinds error');
      expect((badKinds as Error).message).not.toContain(PAT_FUZZ);

      // Presenters redact and clip the needle in title and rawInput.
      const tool = toolOf(ctx.harness, 'omnara_read_timeline');
      const presenterArgs = {
        agentId: AGT,
        view: 'messages',
        eventKinds: ['model_output'],
        contains: `Bearer ${PAT_FUZZ} ${ORG_FUZZ}`,
      };
      const callView = tool.presentCall?.(presenterArgs);
      const resultView = tool.presentResult?.(presenterArgs, {
        content: [{ type: 'text', text: `body ${ALL_SECRET_TEXT}` }],
        isError: false,
      });
      assertNoSentinels(callView, 'contains presentCall');
      assertNoSentinels(resultView, 'contains presentResult');
      expect(JSON.stringify(callView)).toContain('[REDACTED]');
      expect(JSON.stringify(resultView)).toContain('[REDACTED]');
      expect(JSON.stringify(callView)).not.toContain(PAT_FUZZ);
      expect(JSON.stringify(resultView)).not.toContain(PAT_FUZZ);
    } finally {
      ctx.dispose();
    }
  });

  it('never leaks an ephemeral secret in a contains needle across render and presenters', async () => {
    const ephemeral = `eph-${'Z'.repeat(70)}-secret`;
    const fragment = 'ZZZZ';
    const unregister = registerEphemeralSecret(ephemeral);
    const ctx = await createFuzzContext();
    try {
      ctx.setHandler((request) => {
        const path = new URL(request.url).pathname;
        const api = `/v1/orgs/${ORG}/projects/${PROJ}/agents/${AGT}`;
        if (path === `${api}/events`) return jsonResponse(eventsPage());
        return jsonResponse({ error: `unexpected ${path}` }, 404);
      });

      const args = { agentId: AGT, view: 'messages', contains: ephemeral };
      const result = (await executeAndAssertClean(
        ctx.harness,
        'omnara_read_timeline',
        args,
      )) as Record<string, unknown>;
      expect(result.events).toEqual([]);
      expect(JSON.stringify(result)).not.toContain(ephemeral);
      expect(JSON.stringify(result)).not.toContain(fragment);

      const tool = toolOf(ctx.harness, 'omnara_read_timeline');
      const render = renderedText(tool, args, result);
      expect(render).toContain('contains: "[REDACTED]"');
      expect(render).not.toContain(ephemeral);
      expect(render).not.toContain(fragment);
      for (const sentinel of ALL_SENTINELS) expect(render).not.toContain(sentinel);

      const callView = tool.presentCall?.(args);
      const resultView = tool.presentResult?.(args, {
        content: [{ type: 'text', text: `body ${ephemeral}` }],
        isError: false,
      });
      assertNoSentinels(callView, 'ephemeral contains presentCall');
      assertNoSentinels(resultView, 'ephemeral contains presentResult');
      expect(callView?.title).toContain('contains: "[REDACTED]"');
      expect(resultView?.title).toContain('contains: "[REDACTED]"');
      const callRaw = (callView as { rawInput?: Record<string, unknown> } | undefined)?.rawInput;
      expect(callRaw?.contains).toBe('[REDACTED]');
      for (const view of [callView, resultView]) {
        expect(JSON.stringify(view)).toContain('[REDACTED]');
        expect(JSON.stringify(view)).not.toContain(ephemeral);
        expect(JSON.stringify(view)).not.toContain(fragment);
      }
    } finally {
      unregister();
      ctx.dispose();
    }
  });

  it('redacts poisoned SSE saved events, SSE error frames, and malformed SSE frames', async () => {
    // Valid poisoned saved event over a real SSE body.
    {
      const ctx = await createFuzzContext();
      try {
        ctx.setHandler((request, init) => {
          const path = new URL(request.url).pathname;
          if (
            path === `/v1/orgs/${ORG}/projects/${PROJ}/agents/${AGT}/events` &&
            new URL(request.url).searchParams.get('before_sequence') === '0'
          ) {
            return jsonResponse({
              data: [],
              next_after_sequence: 0,
              next_before_sequence: null,
              has_more: false,
            });
          }
          if (path === `/v1/orgs/${ORG}/projects/${PROJ}/agents/${AGT}/events/stream`) {
            return sseResponse([sseFrame(modelOutputEvent(1, `Stream ${ALL_SECRET_TEXT}`))], {
              signal: init?.signal ?? null,
              closeAfter: false,
            });
          }
          return jsonResponse({ error: `unexpected ${path}` }, 404);
        });
        await executeAndAssertClean(ctx.harness, 'omnara_watch_agent', {
          action: 'start',
          agentId: AGT,
        });
        const wait = (await executeAndAssertClean(ctx.harness, 'omnara_wait_for_update', {
          agentId: AGT,
          afterSequence: 0,
          timeoutMs: 1_000,
        })) as Record<string, unknown>;
        expect(wait.status).toBe('update');
        expect(JSON.stringify(wait)).toContain('[REDACTED]');
        await executeAndAssertClean(ctx.harness, 'omnara_watch_agent', {
          action: 'status',
          agentId: AGT,
        });
        await executeAndAssertClean(ctx.harness, 'omnara_watch_agent', {
          action: 'stop',
          agentId: AGT,
        });
      } finally {
        ctx.dispose();
      }
    }
    // SSE error frame with secret sentinels.
    {
      const ctx = await createFuzzContext();
      try {
        ctx.setHandler((request) => {
          const path = new URL(request.url).pathname;
          if (
            path === `/v1/orgs/${ORG}/projects/${PROJ}/agents/${AGT}/events` &&
            new URL(request.url).searchParams.get('before_sequence') === '0'
          ) {
            return jsonResponse({
              data: [],
              next_after_sequence: 0,
              next_before_sequence: null,
              has_more: false,
            });
          }
          if (path === `/v1/orgs/${ORG}/projects/${PROJ}/agents/${AGT}/events/stream`) {
            return sseResponse(
              [
                sseFrame({
                  error: `SSE upstream failure ${ALL_SECRET_TEXT}`,
                  code: 'bad_request',
                }),
              ],
              { closeAfter: true },
            );
          }
          return jsonResponse({ error: `unexpected ${path}` }, 404);
        });
        await executeAndAssertClean(ctx.harness, 'omnara_watch_agent', {
          action: 'start',
          agentId: AGT,
        });
        // Let the SDK decode the error frame and fail the stream.
        for (let i = 0; i < 50; i += 1) {
          const status = ctx.harness.service.streamHub.status(AGT);
          if (status.connectionState === 'error') break;
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        }
        const status = (await executeAndAssertClean(ctx.harness, 'omnara_watch_agent', {
          action: 'status',
          agentId: AGT,
        })) as Record<string, unknown>;
        expect(status.connectionState).toBe('error');
        if (typeof status.lastError === 'string') {
          expect(status.lastError).toContain('[REDACTED]');
        }
        const wait = (await executeAndAssertClean(ctx.harness, 'omnara_wait_for_update', {
          agentId: AGT,
          afterSequence: 0,
          timeoutMs: 100,
        })) as Record<string, unknown>;
        expect(['stream_error', 'timeout']).toContain(wait.reason);
      } finally {
        ctx.dispose();
      }
    }
    // Malformed SSE frame carrying both secret and payload sentinels.
    {
      const ctx = await createFuzzContext();
      try {
        ctx.setHandler((request) => {
          const path = new URL(request.url).pathname;
          if (
            path === `/v1/orgs/${ORG}/projects/${PROJ}/agents/${AGT}/events` &&
            new URL(request.url).searchParams.get('before_sequence') === '0'
          ) {
            return jsonResponse({
              data: [],
              next_after_sequence: 0,
              next_before_sequence: null,
              has_more: false,
            });
          }
          if (path === `/v1/orgs/${ORG}/projects/${PROJ}/agents/${AGT}/events/stream`) {
            return sseResponse(
              [
                `data: {"event_kind":"model_output","sequence":1,"text":"${ALL_SECRET_TEXT} ${ALL_PAYLOAD_TEXT}"}\n\n`,
              ],
              { closeAfter: true },
            );
          }
          return jsonResponse({ error: `unexpected ${path}` }, 404);
        });
        await executeAndAssertClean(ctx.harness, 'omnara_watch_agent', {
          action: 'start',
          agentId: AGT,
        });
        for (let i = 0; i < 50; i += 1) {
          const status = ctx.harness.service.streamHub.status(AGT);
          if (status.connectionState === 'error') break;
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        }
        const status = (await executeAndAssertClean(ctx.harness, 'omnara_watch_agent', {
          action: 'status',
          agentId: AGT,
        })) as Record<string, unknown>;
        expect(status.connectionState).toBe('error');
        assertNoSentinels(status, 'malformed SSE watch status');
      } finally {
        ctx.dispose();
      }
    }
  });
});

describe('Batch 5 secret-leak fuzz: interactions, artifact, and memory', () => {
  it('redacts poisoned interactions list/resolve responses and answers', async () => {
    const ctx = await createFuzzContext();
    try {
      ctx.setHandler((request) => {
        const url = new URL(request.url);
        const method = request.method;
        const path = url.pathname;
        const api = `/v1/orgs/${ORG}/projects/${PROJ}`;
        if (method === 'GET' && path === `${api}/agents/${AGT}/interactions`) {
          return jsonResponse(interactionListResponse());
        }
        if (method === 'GET' && path === `${api}/interactions`) {
          return jsonResponse(interactionListResponse());
        }
        if (method === 'POST' && path === `${api}/agents/${AGT}/interactions/${INT}/resolve`) {
          return jsonResponse(interactionResolveResponse());
        }
        return jsonResponse({ error: `unexpected ${method} ${path}` }, 404);
      });

      const agentList = (await executeAndAssertClean(ctx.harness, 'omnara_interactions', {
        action: 'list',
        agentId: AGT,
      })) as Record<string, unknown>;
      expect(JSON.stringify(agentList)).toContain('[REDACTED]');
      const projectList = (await executeAndAssertClean(ctx.harness, 'omnara_interactions', {
        action: 'list',
      })) as Record<string, unknown>;
      expect(JSON.stringify(projectList)).toContain('[REDACTED]');
      const resolved = (await executeAndAssertClean(ctx.harness, 'omnara_interactions', {
        action: 'resolve',
        agentId: AGT,
        interactionId: INT,
        answers: [{ optionIndices: [0], text: `answer ${ALL_SECRET_TEXT}` }],
      })) as Record<string, unknown>;
      expect(JSON.stringify(resolved)).toContain('[REDACTED]');
      expect(JSON.stringify(resolved)).not.toContain(PAT_FUZZ);
    } finally {
      ctx.dispose();
    }
  });

  it('redacts poisoned artifact metadata/text/headers and hides binary payload sentinels', async () => {
    const ctx = await createFuzzContext();
    try {
      let metadata: Record<string, unknown> = artifactFixture();
      ctx.setHandler((request) => {
        const url = new URL(request.url);
        const path = url.pathname;
        const api = `/v1/orgs/${ORG}/projects/${PROJ}/agents/${AGT}`;
        if (path === `${api}/artifacts/${ART}`) {
          return jsonResponse(metadata);
        }
        if (path === `${api}/artifacts/${ART}/content`) {
          if (metadata.content_type === 'application/octet-stream') {
            return textResponse(`${ARTIFACT_PAYLOAD} ${ALL_SECRET_TEXT}`, 200, {
              'content-type': 'application/octet-stream',
              'X-Omnara-File-Digest': `digest-${PAT_FUZZ}-${ORG_FUZZ}-${DEVICE_FUZZ}`,
              ...poisonedErrorHeaders(),
            });
          }
          if (metadata.content_type === 'application/json') {
            return jsonResponse({ ok: true, secret: ALL_SECRET_TEXT });
          }
          return textResponse(`Artifact text ${ALL_SECRET_TEXT}`, 200, {
            'content-type': `text/plain; note=${PAT_FUZZ}`,
            'X-Omnara-File-Digest': `digest-${ORG_FUZZ}-${DEVICE_FUZZ}`,
            ...poisonedErrorHeaders(),
          });
        }
        if (path === `${api}/events`) return jsonResponse(eventsPage());
        return jsonResponse({ error: `unexpected ${path}` }, 404);
      });

      const metadataResult = (await executeAndAssertClean(ctx.harness, 'omnara_artifact', {
        action: 'get',
        agentId: AGT,
        artifactId: ART,
      })) as Record<string, unknown>;
      expect(JSON.stringify(metadataResult)).toContain('[REDACTED]');

      metadata = artifactFixture({ content_type: undefined, digest: undefined });
      const textRead = (await executeAndAssertClean(ctx.harness, 'omnara_artifact', {
        action: 'read',
        agentId: AGT,
        artifactId: ART,
      })) as Record<string, unknown>;
      expect(textRead).toMatchObject({ binary: false });
      expect(String(textRead.text)).toContain('[REDACTED]');
      expect(JSON.stringify(textRead)).toContain('[REDACTED]');

      metadata = artifactFixture({ content_type: 'application/octet-stream', digest: undefined, filename: 'blob.bin' });
      const binaryRead = (await executeAndAssertClean(ctx.harness, 'omnara_artifact', {
        action: 'read',
        agentId: AGT,
        artifactId: ART,
      })) as Record<string, unknown>;
      expect(binaryRead).toMatchObject({ binary: true, truncated: false });
      expect('text' in binaryRead).toBe(false);
      assertNoSentinels(binaryRead, 'binary artifact read');
      assertNoSentinels(renderedText(toolOf(ctx.harness, 'omnara_artifact'), {}, binaryRead), 'binary artifact render');

      metadata = artifactFixture({ content_type: 'application/json', digest: undefined });
      const jsonRead = (await executeAndAssertClean(ctx.harness, 'omnara_artifact', {
        action: 'read',
        agentId: AGT,
        artifactId: ART,
      })) as Record<string, unknown>;
      expect(jsonRead).toMatchObject({ action: 'read', binary: false });
      expect(String(jsonRead.text)).toContain('[REDACTED]');
      assertNoSentinels(jsonRead, 'json artifact read');
      assertNoSentinels(renderedText(toolOf(ctx.harness, 'omnara_artifact'), {}, jsonRead), 'json artifact render');

      metadata = artifactFixture();
      const scan = (await executeAndAssertClean(ctx.harness, 'omnara_artifact', {
        action: 'list_from_timeline',
        agentId: AGT,
      })) as Record<string, unknown>;
      expect(scan).toMatchObject({ action: 'list_from_timeline', timelineDerived: true });
      expect(JSON.stringify(scan)).not.toContain(PAT_FUZZ);
    } finally {
      ctx.dispose();
    }
  });

  it('redacts poisoned memory store/file responses and never echoes memory write payloads', async () => {
    const ctx = await createFuzzContext();
    try {
      let storedStore = memoryStoreFixture();
      let fileReadMode: 'text' | 'binary' = 'text';
      ctx.setHandler((request) => {
        const url = new URL(request.url);
        const method = request.method;
        const path = url.pathname;
        const api = `/v1/orgs/${ORG}/projects/${PROJ}`;
        if (method === 'GET' && path === `/v1/orgs/${ORG}/memory-stores`) {
          return jsonResponse(memoryStoreListResponse());
        }
        if (method === 'GET' && path === `${api}/memory-stores`) {
          return jsonResponse(memoryStoreListResponse());
        }
        if (method === 'POST' && path === `${api}/memory-stores`) {
          return jsonResponse(
            memoryStoreFixture({ description: ALL_SECRET_TEXT }),
            201,
          );
        }
        if (method === 'GET' && path === `${api}/memory-stores/${MST}`) {
          return jsonResponse(storedStore);
        }
        if (method === 'PATCH' && path === `${api}/memory-stores/${MST}`) {
          storedStore = memoryStoreFixture({ description: ALL_SECRET_TEXT });
          return jsonResponse(storedStore);
        }
        if (method === 'DELETE' && path === `${api}/memory-stores/${MST}`) {
          return new Response(null, { status: 204 });
        }
        if (method === 'GET' && path === `${api}/memory-stores/${MST}/files`) {
          return jsonResponse(memoryFilesListResponse());
        }
        if (method === 'GET' && path === `${api}/memory-stores/${MST}/file`) {
          if (fileReadMode === 'binary') {
            return textResponse(`${MEMORY_PAYLOAD} ${ALL_SECRET_TEXT}`, 200, {
              'content-type': 'application/octet-stream',
              'X-Omnara-File-Digest': `digest-${PAT_FUZZ}-${ORG_FUZZ}`,
              ...poisonedErrorHeaders(),
            });
          }
          return textResponse(`Memory text ${ALL_SECRET_TEXT}`, 200, {
            'content-type': `text/plain; note=${PAT_FUZZ}`,
            'X-Omnara-File-Digest': `digest-${ORG_FUZZ}-${DEVICE_FUZZ}`,
            ...poisonedErrorHeaders(),
          });
        }
        if (method === 'PUT' && path === `${api}/memory-stores/${MST}/file`) {
          return jsonResponse({ path: 'notes.txt', digest: DIGEST });
        }
        if (method === 'DELETE' && path === `${api}/memory-stores/${MST}/file`) {
          return new Response(null, { status: 204 });
        }
        return jsonResponse({ error: `unexpected ${method} ${path}` }, 404);
      });

      for (const action of ['list', 'list_org'] as const) {
        const list = (await executeAndAssertClean(ctx.harness, 'omnara_memory_stores', {
          action,
        })) as Record<string, unknown>;
        expect(JSON.stringify(list)).toContain('[REDACTED]');
      }
      const got = (await executeAndAssertClean(ctx.harness, 'omnara_memory_stores', {
        action: 'get',
        memoryStoreId: MST,
      })) as Record<string, unknown>;
      expect(JSON.stringify(got)).toContain('[REDACTED]');

      const created = (await executeAndAssertClean(ctx.harness, 'omnara_memory_stores', {
        action: 'create',
        name: 'created-store',
        description: `Description ${ALL_SECRET_TEXT}`,
      })) as Record<string, unknown>;
      expect(JSON.stringify(created)).toContain('[REDACTED]');

      const updated = (await executeAndAssertClean(ctx.harness, 'omnara_memory_stores', {
        action: 'update',
        memoryStoreId: MST,
        description: `Updated ${ALL_SECRET_TEXT}`,
      })) as Record<string, unknown>;
      expect(JSON.stringify(updated)).toContain('[REDACTED]');

      const storeDeleted = (await executeAndAssertClean(ctx.harness, 'omnara_memory_stores', {
        action: 'delete',
        memoryStoreId: MST,
      })) as Record<string, unknown>;
      expect(storeDeleted).toMatchObject({ action: 'delete', deleted: true });

      const files = (await executeAndAssertClean(ctx.harness, 'omnara_memory_files', {
        action: 'list',
        memoryStoreId: MST,
      })) as Record<string, unknown>;
      expect(JSON.stringify(files)).toContain('[REDACTED]');

      fileReadMode = 'text';
      const textRead = (await executeAndAssertClean(ctx.harness, 'omnara_memory_files', {
        action: 'read',
        memoryStoreId: MST,
        path: 'notes.txt',
      })) as Record<string, unknown>;
      expect(textRead).toMatchObject({ binary: false });
      expect(String(textRead.text)).toContain('[REDACTED]');
      expect(JSON.stringify(textRead)).toContain('[REDACTED]');

      fileReadMode = 'binary';
      const binaryRead = (await executeAndAssertClean(ctx.harness, 'omnara_memory_files', {
        action: 'read',
        memoryStoreId: MST,
        path: 'notes.bin',
      })) as Record<string, unknown>;
      expect(binaryRead).toMatchObject({ binary: true, truncated: false });
      expect('text' in binaryRead).toBe(false);
      assertNoSentinels(binaryRead, 'binary memory read');
      assertNoSentinels(
        renderedText(toolOf(ctx.harness, 'omnara_memory_files'), {}, binaryRead),
        'binary memory render',
      );

      const writeContent = `${MEMORY_PAYLOAD} ${ALL_SECRET_TEXT}`;
      const written = (await executeAndAssertClean(ctx.harness, 'omnara_memory_files', {
        action: 'write',
        memoryStoreId: MST,
        path: 'notes.txt',
        content: writeContent,
      })) as Record<string, unknown>;
      expect(written).toMatchObject({ action: 'write', path: 'notes.txt', digest: DIGEST });
      assertNoSentinels(written, 'memory write result');
      assertNoSentinels(
        renderedText(toolOf(ctx.harness, 'omnara_memory_files'), {}, written),
        'memory write render',
      );
      assertNoSentinels(
        toolOf(ctx.harness, 'omnara_memory_files').presentCall?.({
          action: 'write',
          memoryStoreId: MST,
          path: 'notes.txt',
          content: writeContent,
        }),
        'memory write presentCall',
      );

      const fileDeleted = (await executeAndAssertClean(ctx.harness, 'omnara_memory_files', {
        action: 'delete',
        memoryStoreId: MST,
        path: 'notes.txt',
        expectedDigest: DIGEST,
      })) as Record<string, unknown>;
      expect(fileDeleted).toMatchObject({ action: 'delete', deleted: true });
    } finally {
      ctx.dispose();
    }
  });
});

describe('Batch 5 secret-leak fuzz: HTTP errors, malformed data, and presenters', () => {
  const REST_CALLS: Array<[string, Record<string, unknown>]> = [
    ['omnara_list_projects', {}],
    ['omnara_list_resources', { resource: 'machine_pools' }],
    ['omnara_list_resources', { resource: 'agent_profiles' }],
    ['omnara_list_resources', { resource: 'machines' }],
    ['omnara_list_agents', {}],
    ['omnara_get_agent', { agentId: AGT }],
    ['omnara_launch_agent', { profile: APRF }],
    ['omnara_send_message', { agentId: AGT, message: `hello ${PAT_FUZZ}` }],
    ['omnara_cancel_agent', { agentId: AGT }],
    ['omnara_cancel_agent', { agentId: AGT, inputId: AIN }],
    ['omnara_archive_agent', { agentId: AGT }],
    ['omnara_read_timeline', { agentId: AGT }],
    ['omnara_read_timeline', { agentId: AGT, view: 'turns' }],
    ['omnara_read_timeline', { agentId: AGT, view: 'turn_events', turnId: TRN }],
    ['omnara_read_timeline', { agentId: AGT, view: 'messages', contains: 'Output' }],
    [
      'omnara_read_timeline',
      { agentId: AGT, eventKinds: ['model_output'], contains: 'Output' },
    ],
    ['omnara_interactions', { action: 'list', agentId: AGT }],
    ['omnara_interactions', { action: 'list' }],
    [
      'omnara_interactions',
      { action: 'resolve', agentId: AGT, interactionId: INT, answers: [{ optionIndices: [0] }] },
    ],
    ['omnara_artifact', { action: 'get', agentId: AGT, artifactId: ART }],
    ['omnara_artifact', { action: 'read', agentId: AGT, artifactId: ART }],
    ['omnara_artifact', { action: 'list_from_timeline', agentId: AGT }],
    ['omnara_memory_stores', { action: 'list' }],
    ['omnara_memory_stores', { action: 'list_org' }],
    ['omnara_memory_stores', { action: 'get', memoryStoreId: MST }],
    ['omnara_memory_stores', { action: 'create', name: 'created-store' }],
    ['omnara_memory_stores', { action: 'update', memoryStoreId: MST, description: 'updated' }],
    ['omnara_memory_stores', { action: 'delete', memoryStoreId: MST }],
    ['omnara_memory_files', { action: 'list', memoryStoreId: MST }],
    ['omnara_cron_triggers', { action: 'list' }],
    ['omnara_cron_triggers', { action: 'get', cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa' }],
    [
      'omnara_cron_triggers',
      {
        action: 'create',
        name: 'cron-create',
        agentId: AGT,
        cron: '0 9 * * *',
        messageTemplate: `template ${ALL_SECRET_TEXT}`,
        idempotencyKey: `key-${PAT_FUZZ}`,
      },
    ],
    [
      'omnara_cron_triggers',
      {
        action: 'update',
        cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        name: 'cron-renamed',
        deliveryMode: 'steering',
      },
    ],
    [
      'omnara_cron_triggers',
      {
        action: 'create',
        name: 'cron-int-create',
        integrationId: 'itg_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        settings: {
          channel: `chan ${ALL_SECRET_TEXT}`,
          token: PAT_FUZZ,
          nested: { payload: ARTIFACT_PAYLOAD },
        },
        cron: '0 9 * * *',
        idempotencyKey: `int-key-${PAT_FUZZ}`,
      },
    ],
    [
      'omnara_cron_triggers',
      {
        action: 'update',
        cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        integrationId: 'itg_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        settings: {
          channel: `chan ${ALL_SECRET_TEXT}`,
          token: PAT_FUZZ,
          nested: { payload: ARTIFACT_PAYLOAD },
        },
        name: 'cron-int-renamed',
      },
    ],
    [
      'omnara_cron_triggers',
      { action: 'delete', cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa' },
    ],
    [
      'omnara_cron_triggers',
      {
        action: 'run',
        cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        idempotencyKey: `run-${PAT_FUZZ}`,
      },
    ],
    ['omnara_memory_files', { action: 'read', memoryStoreId: MST, path: 'notes.txt' }],
    [
      'omnara_memory_files',
      {
        action: 'write',
        memoryStoreId: MST,
        path: 'notes.txt',
        content: `${MEMORY_PAYLOAD} ${ALL_SECRET_TEXT}`,
      },
    ],
    [
      'omnara_memory_files',
      { action: 'delete', memoryStoreId: MST, path: 'notes.txt', expectedDigest: DIGEST },
    ],
  ];

  it('redacts poisoned 401/403/409/422/500 bodies, headers, error codes, messages, and causes across all routes', async () => {
    const ctx = await createFuzzContext();
    try {
      for (const [name, args] of REST_CALLS) {
        for (const status of [401, 403, 409, 422, 500]) {
          ctx.setHandler(() => poisonedErrorResponse(status));
          let error: unknown;
          let result: unknown;
          try {
            result = await toolOf(ctx.harness, name).execute(args, execFor());
          } catch (caught) {
            error = caught;
          }
          expect(error !== undefined || result !== undefined, `${name} ${status}`).toBe(true);
          if (error !== undefined) {
            assertErrorClean(error, `${name} ${status}`);
            expect((error as { status?: number }).status, `${name} ${status}`).toBe(status);
            if ((error as { code?: unknown }).code !== undefined) {
              expect((error as { code?: string }).code).toBe('[REDACTED]');
            }
          } else {
            assertResultClean(toolOf(ctx.harness, name), args, result);
          }
        }
      }
    } finally {
      ctx.dispose();
    }
  });

  it('redacts malformed JSON and schema-invalid responses carrying secrets and payload headers', async () => {
    const ctx = await createFuzzContext();
    try {
      const calls: Array<[string, Record<string, unknown>]> = [
        ['omnara_list_projects', {}],
        ['omnara_list_agents', {}],
        ['omnara_get_agent', { agentId: AGT }],
        ['omnara_read_timeline', { agentId: AGT }],
        ['omnara_read_timeline', { agentId: AGT, view: 'messages', contains: 'Output' }],
        ['omnara_interactions', { action: 'list', agentId: AGT }],
        ['omnara_artifact', { action: 'get', agentId: AGT, artifactId: ART }],
        ['omnara_memory_stores', { action: 'list' }],
        ['omnara_memory_files', { action: 'list', memoryStoreId: MST }],
    ['omnara_cron_triggers', { action: 'list' }],
    ['omnara_cron_triggers', { action: 'get', cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa' }],
      ];
      for (const [name, args] of calls) {
        ctx.setHandler(() =>
          textResponse(`not-json ${ALL_SECRET_TEXT}`, 200, {
            'content-type': 'application/json',
            ...poisonedErrorHeaders(),
          }),
        );
        const invalidJson = await captureError(ctx.harness, name, args);
        assertErrorClean(invalidJson, `${name} invalid JSON`);

        ctx.setHandler(() =>
          jsonResponse(
            {
              data: [{ id: PAT_FUZZ, name: ORG_FUZZ }],
              next_after_sequence: 'bad',
              next_before_sequence: ORG_FUZZ,
              next_cursor: DEVICE_FUZZ,
              has_more: DEVICE_FUZZ,
            },
            200,
            poisonedErrorHeaders(),
          ),
        );
        const invalidShape = await captureError(ctx.harness, name, args);
        assertErrorClean(invalidShape, `${name} invalid shape`);
      }
    } finally {
      ctx.dispose();
    }
  });

  it('redacts presentCall/presentResult views for all 26 tools including memory write content', async () => {
    const ctx = await createFuzzContext();
    const harness = ctx.harness;
    try {
      expect(harness.tools).toHaveLength(26);
      const argsByTool: Record<string, Record<string, unknown>> = {
        omnara_auth_status: {},
        omnara_login_start: {},
        omnara_login_poll: { loginSessionId: `login-${PAT_FUZZ}-${ORG_FUZZ}-${DEVICE_FUZZ}` },
        omnara_logout: {},
        omnara_list_projects: {
          orgId: `org-${PAT_FUZZ}`,
          cursor: `cur-${ORG_FUZZ}-${DEVICE_FUZZ}`,
          limit: 10,
        },
        omnara_list_resources: {
          resource: 'machine_pools',
          orgId: PAT_FUZZ,
          projectId: ORG_FUZZ,
          name: DEVICE_FUZZ,
          cursor: PAT_FUZZ,
        },
        omnara_list_agents: {
          orgId: PAT_FUZZ,
          projectId: ORG_FUZZ,
          parentAgentId: DEVICE_FUZZ,
          name: ALL_SECRET_TEXT,
          agentProfileId: PAT_FUZZ,
          cursor: ORG_FUZZ,
        },
        omnara_get_agent: { agentId: `agt-${PAT_FUZZ}-${ORG_FUZZ}` },
        omnara_launch_agent: {
          profile: `aprf-${PAT_FUZZ}`,
          name: `name ${ORG_FUZZ}`,
          message: `msg ${DEVICE_FUZZ}`,
        },
        omnara_send_message: {
          agentId: `agt-${PAT_FUZZ}-${ORG_FUZZ}`,
          message: `message ${ALL_SECRET_TEXT}`,
          deliveryMode: 'queued',
        },
        omnara_cancel_agent: {
          agentId: `agt-${PAT_FUZZ}`,
          inputId: `ain-${ORG_FUZZ}-${DEVICE_FUZZ}`,
        },
        omnara_archive_agent: { agentId: `agt-${PAT_FUZZ}-${DEVICE_FUZZ}` },
        omnara_read_timeline: {
          agentId: `agt-${PAT_FUZZ}`,
          turnId: `trn-${ORG_FUZZ}`,
        },
        omnara_watch_agent: { action: 'status', agentId: `agt-${PAT_FUZZ}` },
        omnara_wait_for_update: { agentId: `agt-${PAT_FUZZ}` },
        omnara_interactions: {
          action: 'resolve',
          agentId: `agt-${PAT_FUZZ}`,
          interactionId: `int-${ORG_FUZZ}`,
          answers: [{ optionIndices: [0], text: `answer ${DEVICE_FUZZ}` }],
        },
        omnara_artifact: {
          action: 'read',
          agentId: `agt-${PAT_FUZZ}`,
          artifactId: `art-${ORG_FUZZ}-${DEVICE_FUZZ}`,
        },
        omnara_memory_stores: {
          action: 'create',
          orgId: PAT_FUZZ,
          projectId: ORG_FUZZ,
          memoryStoreId: DEVICE_FUZZ,
          name: `name-${PAT_FUZZ}`,
          description: ALL_SECRET_TEXT,
          cursor: ORG_FUZZ,
        },
        omnara_agent_backlog: {
          action: 'list',
          orgId: PAT_FUZZ,
          projectId: ORG_FUZZ,
          agentId: `agt-${PAT_FUZZ}`,
          cursor: DEVICE_FUZZ,
        },
        omnara_tokens: {
          action: 'revoke',
          tokenId: `pat-${PAT_FUZZ}-${ORG_FUZZ}`,
        },
        omnara_agent_config: {
          action: 'update',
          orgId: PAT_FUZZ,
          projectId: ORG_FUZZ,
          agentId: `agt-${PAT_FUZZ}`,
          sourceFormat: 'yaml',
          expectedCurrentConfigId: DEVICE_FUZZ,
          idempotencyKey: PAT_FUZZ,
        },
        omnara_agent_profiles: {
          action: 'update',
          orgId: PAT_FUZZ,
          projectId: ORG_FUZZ,
          agentProfileId: `aprf-${PAT_FUZZ}`,
          name: `name ${ORG_FUZZ}`,
          configId: `acfg-${DEVICE_FUZZ}`,
          expectedCurrentConfigId: DEVICE_FUZZ,
          idempotencyKey: PAT_FUZZ,
        },
        omnara_skills: {
          action: 'get',
          orgId: PAT_FUZZ,
          projectId: ORG_FUZZ,
          skillId: `skl-${PAT_FUZZ}`,
          name: `name ${ORG_FUZZ}`,
          ownerKind: 'project',
          ownerProjectId: PROJ,
          availabilitySource: 'grant',
          sort: 'name',
          cursor: DEVICE_FUZZ,
          limit: 5,
        },
        omnara_cron_triggers: {
          action: 'get',
          orgId: PAT_FUZZ,
          projectId: ORG_FUZZ,
          cronTriggerId: `cron-${PAT_FUZZ}`,
          name: `name ${ORG_FUZZ}`,
          agentId: `agt-${PAT_FUZZ}`,
          agentProfileId: `aprf-${DEVICE_FUZZ}`,
          integrationId: `itg-${PAT_FUZZ}`,
          settings: {
            channel: `chan ${ALL_SECRET_TEXT}`,
            token: PAT_FUZZ,
            nested: { note: ALL_SECRET_TEXT },
          },
          cron: `0 9 * * * ${PAT_FUZZ}`,
          timezone: ORG_FUZZ,
          messageTemplate: `template ${ALL_SECRET_TEXT}`,
          enabled: true,
          deliveryMode: 'queued',
          idempotencyKey: PAT_FUZZ,
          sort: 'name',
          cursor: DEVICE_FUZZ,
          limit: 5,
        },
        omnara_usage: {
          target: 'agent',
          view: 'report',
          orgId: PAT_FUZZ,
          projectId: ORG_FUZZ,
          agentId: `agt-${PAT_FUZZ}`,
          since: ALL_SECRET_TEXT,
        },
        omnara_memory_files: {
          action: 'write',
          orgId: PAT_FUZZ,
          projectId: ORG_FUZZ,
          memoryStoreId: DEVICE_FUZZ,
          path: `path-${PAT_FUZZ}-${ORG_FUZZ}`,
          expectedDigest: DEVICE_FUZZ,
          content: `${MEMORY_PAYLOAD} ${ARTIFACT_PAYLOAD}`,
        },
      };

      for (const tool of harness.tools) {
        const args = argsByTool[tool.name];
        expect(args, `fuzz args for ${tool.name}`).toBeDefined();
        const callView = tool.presentCall?.(args);
        expect(callView, `${tool.name} presentCall`).toBeDefined();
        assertNoSentinels(callView, `${tool.name} presentCall view`);

        for (const isError of [false, true]) {
          const resultView = tool.presentResult?.(args, {
            content: [
              { type: 'text', text: `Result ${ALL_SECRET_TEXT} ${isError ? 'error' : 'ok'}` },
            ],
            isError,
          });
          expect(resultView, `${tool.name} presentResult`).toBeDefined();
          assertNoSentinels(resultView, `${tool.name} presentResult view`);
        }
      }

      // Memory write content payloads must never be copied into presenter views.
      const memoryFiles = toolOf(harness, 'omnara_memory_files');
      assertNoSentinels(
        memoryFiles.presentCall?.({
          action: 'write',
          memoryStoreId: MST,
          path: 'notes.txt',
          content: `${MEMORY_PAYLOAD} ${ARTIFACT_PAYLOAD} ${ALL_SECRET_TEXT}`,
        }),
        'memory write content presenter',
      );
      // Auth tools must not expose raw device-code/payload secrets in their presenters.
      for (const name of ['omnara_auth_status', 'omnara_login_start', 'omnara_login_poll', 'omnara_logout']) {
        const tool = toolOf(harness, name);
        const view = tool.presentResult?.(
          {},
          {
            content: [{ type: 'text', text: `Error ${ALL_SECRET_TEXT}` }],
            isError: true,
          },
        );
        assertNoSentinels(view, `${name} error presenter`);
      }
    } finally {
      ctx.dispose();
    }
  });
});
