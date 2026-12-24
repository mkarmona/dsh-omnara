import { readFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { projectToolSchema, validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { MAX_MEMORY_FILE_BYTES } from '@omnara/sdk';
import {
  AGT_A,
  AIN_A,
  APRF_A,
  ART_A,
  ARTIFACT_DIGEST,
  ARTIFACT_TEXT,
  INT_A,
  MST_A,
  ORG_A,
  PAT_E2E,
  PROJ_A,
  UPDATED,
  buildAgentInputEvent,
  buildModelOutputEvent,
  buildToolCallUpdate,
  createMockOmnaraServer,
  mountPluginWithCordis,
  sseEventFrame,
} from './helpers/e2e-server.js';
import type { MountedPlugin, MockOmnaraServer } from './helpers/e2e-server.js';

const repoRoot = join(import.meta.dirname, '..');

afterEach(() => {
  vi.restoreAllMocks();
});

async function callTool(
  mounted: MountedPlugin,
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const tool = mounted.tools.get(name);
  expect(tool, `missing tool ${name}`).toBeDefined();
  const definition = tool as ToolDefinition;
  const controller = new AbortController();
  const result = await definition.execute(args, { signal: controller.signal } as never);
  expect(validateJsonSchemaValue(definition.output.schema, result), `${name} output schema`).toEqual(
    [],
  );
  const blocks = definition.output.render(args, result as never);
  expect(Array.isArray(blocks), `${name} render blocks`).toBe(true);
  expect(blocks.length, `${name} render blocks`).toBeGreaterThan(0);
  for (const block of blocks) {
    expect(block.type).toBe('text');
    if (block.type === 'text') {
      expect(block.text.length, `${name} render block length`).toBeLessThanOrEqual(
        mounted.config.maxRenderTextChars,
      );
    }
  }
  expect(definition.presentCall?.(args), `${name} presentCall`).toBeDefined();
  expect(
    definition.presentResult?.(args, { content: blocks, isError: false }),
    `${name} presentResult`,
  ).toBeDefined();
  return result;
}

async function waitFor(
  predicate: () => boolean,
  label: string,
  timeoutMs = 4_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function expectToolRejects(
  mounted: MountedPlugin,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const tool = mounted.tools.get(name);
  expect(tool, `missing tool ${name}`).toBeDefined();
  try {
    await (tool as ToolDefinition).execute(args, {
      signal: new AbortController().signal,
    } as never);
  } catch (error) {
    return error;
  }
  throw new Error(`${name} was expected to reject`);
}

function publishedResourceCounts(): { tcpServers: number; tcpSockets: number; timeouts: number } {
  const resources = process.getActiveResourcesInfo();
  return {
    tcpServers: resources.filter((name) => name === 'TCPServerWrap').length,
    tcpSockets: resources.filter((name) => name === 'TCPSocketWrap').length,
    timeouts: resources.filter((name) => name === 'Timeout').length,
  };
}

describe('Batch 5 E2E mocked HTTP/SSE lifecycle', () => {
  it('runs the 19-tool lifecycle over real HTTP/SSE with real Cordis mounting and zero dangling handles', async () => {
    const baselineResources = publishedResourceCounts();
    const server: MockOmnaraServer = createMockOmnaraServer();
    await server.start();

    const listenSpy = vi.spyOn(net.Server.prototype, 'listen');
    let mounted: MountedPlugin | undefined;
    try {
      mounted = await mountPluginWithCordis({
        apiBaseUrl: server.apiBaseUrl,
        issuerUrl: server.origin,
        allowInsecureHttp: true,
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxPollWaitMs: 1_300,
        defaultWaitTimeoutMs: 2_000,
      });

      // 1. Unauthenticated auth status: no credential, no network request.
      const statusBefore = (await callTool(mounted, 'omnara_auth_status')) as Record<
        string,
        unknown
      >;
      expect(statusBefore).toMatchObject({
        configured: false,
        authenticated: false,
        reason: 'unconfigured',
        credentialRefName: 'OMNARA_TOKEN',
      });
      expect(server.requests).toHaveLength(0);

      // 2. Device login start: device code stays in host memory and never leaves.
      const loginStart = (await callTool(mounted, 'omnara_login_start')) as Record<string, unknown>;
      expect(loginStart.loginSessionId).toEqual(expect.any(String));
      expect(loginStart.userCode).toBe('E2E-CODE');
      expect(loginStart.verificationUri).toBe(
        `${server.origin}/device?user_code=E2E-CODE`,
      );
      expect(loginStart.verificationUriComplete).toBe(
        `${server.origin}/device?user_code=E2E-CODE&complete=1`,
      );
      expect(JSON.stringify(loginStart)).not.toContain(server.deviceCode);
      expect(server.requests.some((request) => request.path === '/.well-known/oauth-authorization-server')).toBe(
        true,
      );
      const deviceRequest = server.requests.find(
        (request) => request.path === '/oauth/device_authorization',
      );
      expect(deviceRequest?.method).toBe('POST');
      expect(deviceRequest?.bodyText).toContain('client_id=omnara-cli');
      expect(deviceRequest?.bodyText).toContain('token_name=');

      // 3. First poll remains pending after the bounded poll window and keeps the session reusable.
      const pendingPoll = (await callTool(mounted, 'omnara_login_poll', {
        loginSessionId: loginStart.loginSessionId,
      })) as Record<string, unknown>;
      expect(pendingPoll.status).toBe('pending');
      expect(pendingPoll.loginSessionId).toBe(loginStart.loginSessionId);
      expect(JSON.stringify(pendingPoll)).not.toContain(server.deviceCode);

      // 4. Approve in the mock browser flow and poll again: token is persisted, never returned.
      server.approveToken();
      const authenticatedPoll = (await callTool(mounted, 'omnara_login_poll', {
        loginSessionId: loginStart.loginSessionId,
      })) as Record<string, unknown>;
      expect(authenticatedPoll.status).toBe('authenticated');
      expect(authenticatedPoll.user).toMatchObject({
        id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        email: 'e2e@example.test',
        displayName: 'E2E User',
      });
      expect(JSON.stringify(authenticatedPoll)).not.toContain(PAT_E2E);
      expect(mounted.credentials.state.setCalls).toBe(1);
      expect(mounted.credentials.state.lastSetValue).toBe(PAT_E2E);
      const meRequest = server.requests.find((request) => request.path === '/v1/me');
      expect(meRequest?.headers.authorization).toBe(`Bearer ${PAT_E2E}`);

      // Authenticated status check also uses the real /me route.
      const statusAfter = (await callTool(mounted, 'omnara_auth_status')) as Record<
        string,
        unknown
      >;
      expect(statusAfter).toMatchObject({
        configured: true,
        authenticated: true,
        source: 'file',
        principalKind: 'user',
      });
      expect(JSON.stringify(statusAfter)).not.toContain(PAT_E2E);

      // 5. Launch an agent with a per-call idempotency key.
      const launched = (await callTool(mounted, 'omnara_launch_agent', {
        profile: APRF_A,
        name: 'Builder',
        message: 'Hello from E2E',
        idempotencyKey: 'e2e-launch-1',
      })) as Record<string, unknown>;
      expect(launched).toMatchObject({
        orgId: ORG_A,
        projectId: PROJ_A,
        agentId: AGT_A,
        agentName: 'Builder',
        agentState: 'active',
        inputId: AIN_A,
        idempotencyKey: 'e2e-launch-1',
        replayed: false,
      });
      const launchRequest = server.requests.find(
        (request) =>
          request.method === 'POST' &&
          request.path === `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents`,
      );
      expect(launchRequest?.headers['idempotency-key']).toBe('e2e-launch-1');
      expect(JSON.parse(launchRequest?.bodyText ?? '{}')).toMatchObject({
        profile: APRF_A,
        name: 'Builder',
        message: 'Hello from E2E',
      });

      // 6. Start a live watch and receive a saved event over the real SSE stream.
      const watchStarted = (await callTool(mounted, 'omnara_watch_agent', {
        action: 'start',
        agentId: AGT_A,
      })) as Record<string, unknown>;
      expect(watchStarted).toMatchObject({
        action: 'start',
        agentId: AGT_A,
        status: 'started',
        active: true,
        activeStreams: 1,
      });
      // 6a. Send a message while the watch is active (per-call idempotency key).
      const sent = (await callTool(mounted, 'omnara_send_message', {
        agentId: AGT_A,
        message: 'Hello agent',
      })) as Record<string, unknown>;
      expect(sent).toMatchObject({
        orgId: ORG_A,
        projectId: PROJ_A,
        agentId: AGT_A,
        inputId: AIN_A,
        inputState: 'received',
        deliveryMode: 'queued',
        replayed: false,
      });
      const sendRequest = server.requests.find(
        (request) =>
          request.method === 'POST' &&
          request.path === `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/inputs`,
      );
      expect(sendRequest?.headers['idempotency-key']).toEqual(expect.any(String));
      expect(JSON.parse(sendRequest?.bodyText ?? '{}')).toEqual({
        content_blocks: [{ type: 'text', text: 'Hello agent' }],
      });

      const connection1 = await server.waitForSseConnection(0);
      expect(connection1.request.path).toBe(
        `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/events/stream`,
      );
      expect(connection1.request.query.get('stream_deltas')).toBe('true');
      connection1.send(sseEventFrame(buildAgentInputEvent(1, 'Event one')));
      const eventWait = (await callTool(mounted, 'omnara_wait_for_update', {
        agentId: AGT_A,
        afterSequence: 0,
        timeoutMs: 1_000,
      })) as Record<string, unknown>;
      expect(eventWait).toMatchObject({
        agentId: AGT_A,
        status: 'update',
        reason: 'saved_event',
        nextSequence: 1,
        lastSavedSequence: 1,
        watchActive: true,
      });
      expect(eventWait.events).toEqual([
        expect.objectContaining({ sequence: 1, eventKind: 'agent_input', text: 'Event one' }),
      ]);

      // 7. Tool-call update marks authoritative refresh + pending interaction.
      connection1.send(sseEventFrame(buildToolCallUpdate('awaiting_permission')));
      const toolUpdateWait = (await callTool(mounted, 'omnara_wait_for_update', {
        agentId: AGT_A,
        afterSequence: 1,
        timeoutMs: 1_000,
      })) as Record<string, unknown>;
      expect(toolUpdateWait).toMatchObject({
        status: 'update',
        reason: 'tool_call_update',
        nextSequence: 1,
        needsAuthoritativeRefresh: true,
        pendingInteraction: true,
      });

      // 8. Server closes the stream; SDK reconnects with Last-Event-ID and resumes.
      connection1.end();
      const connection2 = await server.waitForSseConnection(1, 4_000);
      expect(connection2.lastEventId).toBe('1');
      await waitFor(() => {
        const status = mounted!.service.streamHub.status(AGT_A);
        return status.connectionState === 'connected' && status.needsAuthoritativeRefresh;
      }, 'reconnected watch state');
      const secondEventPromise = callTool(mounted, 'omnara_wait_for_update', {
        agentId: AGT_A,
        afterSequence: 1,
        timeoutMs: 1_000,
      });
      connection2.send(sseEventFrame(buildModelOutputEvent(2, 'Event two', ART_A)));
      const secondEvent = (await secondEventPromise) as Record<string, unknown>;
      expect(secondEvent).toMatchObject({
        status: 'update',
        reason: 'saved_event',
        nextSequence: 2,
        lastSavedSequence: 2,
      });
      expect(secondEvent.events).toEqual([
        expect.objectContaining({
          sequence: 2,
          eventKind: 'model_output',
          text: `Event two\n[artifact ${ART_A}]`,
          artifactId: ART_A,
        }),
      ]);

      // 9. Resolve the interaction shown in the stream update.
      const resolved = (await callTool(mounted, 'omnara_interactions', {
        action: 'resolve',
        agentId: AGT_A,
        interactionId: INT_A,
        answers: [{ optionIndices: [0] }],
      })) as Record<string, unknown>;
      expect(resolved).toMatchObject({
        action: 'resolve',
        agentId: AGT_A,
        interactionId: INT_A,
        truncated: false,
      });
      expect(resolved.interaction).toMatchObject({
        id: INT_A,
        state: 'resolved',
        resolution: { answers: [{ optionIndices: [0] }] },
      });
      const resolveRequest = server.requests.find(
        (request) =>
          request.method === 'POST' &&
          request.path ===
            `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/interactions/${INT_A}/resolve`,
      );
      expect(JSON.parse(resolveRequest?.bodyText ?? '{}')).toEqual({
        answers: [{ option_indices: [0] }],
      });

      // 10. Durable timeline read recovers saved events after reconnect.
      const timeline = (await callTool(mounted, 'omnara_read_timeline', {
        agentId: AGT_A,
      })) as Record<string, unknown>;
      expect(timeline).toMatchObject({
        view: 'events',
        orgId: ORG_A,
        projectId: PROJ_A,
        agentId: AGT_A,
        hasMore: false,
        truncated: false,
      });
      expect(timeline.events).toEqual([
        expect.objectContaining({ sequence: 1, eventKind: 'agent_input', text: 'Event one' }),
        expect.objectContaining({
          sequence: 2,
          eventKind: 'model_output',
          text: `Event two\n[artifact ${ART_A}]`,
        }),
      ]);

      // 11. Artifact metadata, text preview, and timeline-derived scan.
      const artifact = (await callTool(mounted, 'omnara_artifact', {
        action: 'get',
        agentId: AGT_A,
        artifactId: ART_A,
      })) as Record<string, unknown>;
      expect(artifact).toMatchObject({
        action: 'get',
        artifactId: ART_A,
        contentType: 'text/plain',
        filename: 'notes.txt',
        digest: ARTIFACT_DIGEST,
        sizeBytes: Buffer.byteLength(ARTIFACT_TEXT),
      });
      const artifactRead = (await callTool(mounted, 'omnara_artifact', {
        action: 'read',
        agentId: AGT_A,
        artifactId: ART_A,
      })) as Record<string, unknown>;
      expect(artifactRead).toMatchObject({
        action: 'read',
        artifactId: ART_A,
        binary: false,
        text: ARTIFACT_TEXT,
        digest: ARTIFACT_DIGEST,
        truncated: false,
      });
      const artifactScan = (await callTool(mounted, 'omnara_artifact', {
        action: 'list_from_timeline',
        agentId: AGT_A,
      })) as Record<string, unknown>;
      expect(artifactScan).toMatchObject({
        action: 'list_from_timeline',
        timelineDerived: true,
        scannedEvents: 2,
        nextAfterSequence: 2,
        nextBeforeSequence: null,
        hasMore: false,
        truncated: false,
      });
      expect(artifactScan.artifacts).toEqual([
        expect.objectContaining({
          artifactId: ART_A,
          sequence: 2,
          eventId: expect.any(String),
          eventKind: 'model_output',
          blockIndex: 1,
        }),
      ]);

      // 12. Memory stores list/get/create/update/delete over real endpoints.
      const storeList = (await callTool(mounted, 'omnara_memory_stores', {
        action: 'list',
      })) as Record<string, unknown>;
      expect(storeList).toMatchObject({
        action: 'list',
        orgId: ORG_A,
        projectId: PROJ_A,
        nextCursor: null,
        truncated: false,
      });
      expect(storeList.stores).toEqual([
        expect.objectContaining({ id: MST_A, name: 'e2e-notes', agentAccess: 'read_write' }),
      ]);
      const storeGet = (await callTool(mounted, 'omnara_memory_stores', {
        action: 'get',
        memoryStoreId: MST_A,
      })) as Record<string, unknown>;
      expect(storeGet).toMatchObject({
        action: 'get',
        store: expect.objectContaining({ id: MST_A, name: 'e2e-notes' }),
      });
      const storeCreate = (await callTool(mounted, 'omnara_memory_stores', {
        action: 'create',
        name: 'created-store',
        description: 'Created in E2E',
        agentAccess: 'read_write',
      })) as Record<string, unknown>;
      expect(storeCreate).toMatchObject({
        action: 'create',
        store: expect.objectContaining({
          name: 'created-store',
          description: 'Created in E2E',
          agentAccess: 'read_write',
        }),
      });
      const createRequest = server.requests.find(
        (request) =>
          request.method === 'POST' &&
          request.path === `/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores`,
      );
      expect(JSON.parse(createRequest?.bodyText ?? '{}')).toEqual({
        name: 'created-store',
        description: 'Created in E2E',
        agent_access: 'read_write',
      });
      const storeUpdate = (await callTool(mounted, 'omnara_memory_stores', {
        action: 'update',
        memoryStoreId: MST_A,
        description: 'Updated in E2E',
        agentAccess: 'read',
      })) as Record<string, unknown>;
      expect(storeUpdate).toMatchObject({
        action: 'update',
        store: expect.objectContaining({
          id: MST_A,
          description: 'Updated in E2E',
          agentAccess: 'read',
        }),
      });
      const updateRequest = server.requests.find(
        (request) =>
          request.method === 'PATCH' &&
          request.path === `/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores/${MST_A}`,
      );
      expect(JSON.parse(updateRequest?.bodyText ?? '{}')).toEqual({
        description: 'Updated in E2E',
        agent_access: 'read',
      });
      const storeDelete = (await callTool(mounted, 'omnara_memory_stores', {
        action: 'delete',
        memoryStoreId: MST_A,
      })) as Record<string, unknown>;
      expect(storeDelete).toMatchObject({
        action: 'delete',
        memoryStoreId: MST_A,
        deleted: true,
      });

      // 13. Memory files write/list/read/delete + fail-closed size refusal.
      const fileWrite = (await callTool(mounted, 'omnara_memory_files', {
        action: 'write',
        memoryStoreId: MST_A,
        path: 'notes.txt',
        content: 'hello memory',
      })) as Record<string, unknown>;
      expect(fileWrite).toMatchObject({
        action: 'write',
        memoryStoreId: MST_A,
        path: 'notes.txt',
        bytesWritten: Buffer.byteLength('hello memory'),
      });
      const writeRequest = server.requests.find(
        (request) =>
          request.method === 'PUT' &&
          request.path === `/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores/${MST_A}/file`,
      );
      expect(writeRequest?.query.get('path')).toBe('notes.txt');
      expect(writeRequest?.bodyBuffer.toString('utf8')).toBe('hello memory');
      expect(writeRequest?.headers['content-type']).toBe('application/octet-stream');
      expect(fileWrite.digest).toBe(server.memoryFileDigest('notes.txt'));

      const fileList = (await callTool(mounted, 'omnara_memory_files', {
        action: 'list',
        memoryStoreId: MST_A,
      })) as Record<string, unknown>;
      expect(fileList).toMatchObject({
        action: 'list',
        memoryStoreId: MST_A,
        nextCursor: null,
        truncated: false,
      });
      expect(fileList.files).toEqual([
        {
          path: 'notes.txt',
          type: 'file',
          sizeBytes: Buffer.byteLength('hello memory'),
          modifiedAt: UPDATED,
        },
      ]);

      const fileRead = (await callTool(mounted, 'omnara_memory_files', {
        action: 'read',
        memoryStoreId: MST_A,
        path: 'notes.txt',
      })) as Record<string, unknown>;
      expect(fileRead).toMatchObject({
        action: 'read',
        memoryStoreId: MST_A,
        path: 'notes.txt',
        binary: false,
        contentType: 'text/plain; charset=UTF-8',
        text: 'hello memory',
        digest: fileWrite.digest,
        truncated: false,
      });

      const requestsBeforeRefusal = server.requests.length;
      const resolvesBeforeRefusal = mounted.credentials.state.resolveCalls;
      const refusal = await expectToolRejects(mounted, 'omnara_memory_files', {
        action: 'write',
        memoryStoreId: MST_A,
        path: 'too-big.txt',
        content: 'a'.repeat(MAX_MEMORY_FILE_BYTES + 1),
      });
      expect(refusal).toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
      });
      expect((refusal as Error).message).toMatch(/10485761|10,485,760|10 MiB/i);
      expect(server.requests.length).toBe(requestsBeforeRefusal);
      expect(mounted.credentials.state.resolveCalls).toBe(resolvesBeforeRefusal);

      const fileDelete = (await callTool(mounted, 'omnara_memory_files', {
        action: 'delete',
        memoryStoreId: MST_A,
        path: 'notes.txt',
        expectedDigest: String(fileWrite.digest),
      })) as Record<string, unknown>;
      expect(fileDelete).toMatchObject({
        action: 'delete',
        memoryStoreId: MST_A,
        path: 'notes.txt',
        deleted: true,
      });
      const deleteFileRequest = server.requests.find(
        (request) =>
          request.method === 'DELETE' &&
          request.path === `/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores/${MST_A}/file`,
      );
      expect(deleteFileRequest?.query.get('path')).toBe('notes.txt');
      expect(deleteFileRequest?.query.get('expected_digest')).toBe(fileWrite.digest);

      // 14. Archive the agent.
      const archived = (await callTool(mounted, 'omnara_archive_agent', {
        agentId: AGT_A,
      })) as Record<string, unknown>;
      expect(archived).toMatchObject({
        orgId: ORG_A,
        projectId: PROJ_A,
        agentId: AGT_A,
        agentName: 'Builder',
        agentState: 'archived',
        archivedAt: UPDATED,
      });

      // 15. Start a second pending login so logout proves pending sessions are cleared too.
      const secondLogin = (await callTool(mounted, 'omnara_login_start')) as Record<
        string,
        unknown
      >;
      expect(secondLogin.loginSessionId).toEqual(expect.any(String));
      const logout = (await callTool(mounted, 'omnara_logout')) as Record<string, unknown>;
      expect(logout).toMatchObject({
        status: 'logged_out',
        credentialRefName: 'OMNARA_TOKEN',
        pendingLoginsCleared: 1,
        revokedRemotely: false,
      });
      expect(mounted.credentials.state.stored).toBeUndefined();
      const statusLoggedOut = (await callTool(mounted, 'omnara_auth_status')) as Record<
        string,
        unknown
      >;
      expect(statusLoggedOut).toMatchObject({
        configured: false,
        authenticated: false,
        reason: 'unconfigured',
      });

      // 16. Plugin opened no listening server at any point.
      expect(listenSpy).not.toHaveBeenCalled();
      expect(mounted.tools.size).toBe(19);
      expect(mounted.service.streamHub.activeCount()).toBe(1);
      expect(server.openSockets()).toBeGreaterThan(0);

      // 17. Fiber/service disposal closes the active SSE stream, tools, timers, and handles.
      const service = mounted.service;
      await mounted.fiber.dispose();
      expectsDisposedState(mounted, service);
      await connection2.closed;
      await waitFor(() => server.openSseConnections() === 0, 'SSE connection close after dispose');
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      const afterDispose = publishedResourceCounts();
      expect(afterDispose.timeouts, 'dangling timers after dispose').toBeLessThanOrEqual(
        baselineResources.timeouts,
      );
    } finally {
      listenSpy.mockRestore();
      await server.close();
    }

    expect(mounted?.tools.size).toBe(0);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    const finalResources = publishedResourceCounts();
    expect(finalResources.tcpServers, 'listening servers after close').toBe(0);
    expect(finalResources.tcpSockets, 'open sockets after close').toBe(0);
    expect(finalResources.timeouts, 'timers after close').toBeLessThanOrEqual(
      baselineResources.timeouts,
    );
  }, 20_000);
});

function expectsDisposedState(
  mounted: MountedPlugin,
  service: MountedPlugin['service'],
): void {
  expect(mounted.tools.size).toBe(0);
  expect(service.streamHub.activeCount()).toBe(0);
  expect(service.loginStore.size).toBe(0);
}

describe('Batch 5 first-turn prompt token measurement for the 19-tool surface', () => {
  const EXPECTED_TOKENS: Record<string, number> = {
    omnara_archive_agent: 146,
    omnara_artifact: 404,
    omnara_auth_status: 76,
    omnara_cancel_agent: 198,
    omnara_get_agent: 192,
    omnara_interactions: 519,
    omnara_launch_agent: 277,
    omnara_list_agents: 399,
    omnara_list_projects: 141,
    omnara_list_resources: 398,
    omnara_login_poll: 104,
    omnara_login_start: 54,
    omnara_logout: 52,
    omnara_memory_files: 441,
    omnara_memory_stores: 406,
    omnara_read_timeline: 403,
    omnara_send_message: 266,
    omnara_wait_for_update: 206,
    omnara_watch_agent: 279,
  };
  const EXPECTED_CHARS = 19_817;
  const EXPECTED_TOTAL_TOKENS = 4_961;
  

  it('projects model-facing schemas with projectToolSchema and pins the recorded README/plan total', async () => {
    const mounted = await mountPluginWithCordis({
      apiBaseUrl: 'https://api.omnara.com/v1',
      issuerUrl: 'https://app.omnara.com',
    });
    try {
      expect(mounted.tools.size).toBe(19);
      let totalChars = 0;
      let totalTokens = 0;
      for (const name of Object.keys(EXPECTED_TOKENS).sort()) {
        const tool = mounted.tools.get(name);
        expect(tool, name).toBeDefined();
        const projected = projectToolSchema(tool as ToolDefinition, true);
        expect(Object.keys(projected).sort()).toEqual(['description', 'name', 'parameters']);
        expect(projected['execute' as keyof typeof projected]).toBeUndefined();
        expect(projected['output' as keyof typeof projected]).toBeUndefined();
        expect(projected['presentCall' as keyof typeof projected]).toBeUndefined();
        expect(projected['presentResult' as keyof typeof projected]).toBeUndefined();
        const serialized = JSON.stringify({
          name: projected.name,
          description: projected.description,
          parameters: projected.parameters,
        });
        totalChars += serialized.length;
        const tokens = Math.ceil(serialized.length / 4);
        totalTokens += tokens;
        expect(tokens, `${name} tokens`).toBe(EXPECTED_TOKENS[name]);
      }
      expect(totalChars).toBe(EXPECTED_CHARS);
      expect(totalTokens).toBe(EXPECTED_TOTAL_TOKENS);
    } finally {
      await mounted.fiber.dispose();
    }

    const readme = readFileSync(join(repoRoot, 'README.md'), 'utf8');
    expect(readme).toMatch(/4,961|4961/);
    expect(readme).toMatch(/19,817|19817/);
    expect(readme).toMatch(/chars\s*\/\s*4|chars\/4/i);
    expect(readme).toMatch(/prompt token/i);
    const plan = readFileSync(
      join(repoRoot, 'docs/superpowers/plans/2026-12-24-dsh-omnara.md'),
      'utf8',
    );
    const batch5Log = plan.slice(plan.indexOf('### Batch 5'));
    expect(batch5Log).toMatch(/4,961|4961/);
    expect(batch5Log).toMatch(/chars\s*\/\s*4|chars\/4/i);
  });

  it('pins the shortened shared parameter copy and discovery pointers across tools', async () => {
    const mounted = await mountPluginWithCordis({
      apiBaseUrl: 'https://api.omnara.com/v1',
      issuerUrl: 'https://app.omnara.com',
    });
    try {
      const propDescription = (toolName: string, prop: string): string | undefined => {
        const tool = mounted.tools.get(toolName);
        expect(tool, toolName).toBeDefined();
        const properties = (
          tool as ToolDefinition
        ).parameters as { properties?: Record<string, { description?: string }> };
        return properties.properties?.[prop]?.description;
      };
      const orgText =
        'Organization ID (org_...). Overrides defaultOrgId; else the configured default or the only visible organization.';
      const projectText =
        'Project ID (proj_...). Overrides defaultProjectId; find one with omnara_list_projects.';
      const cursorText = 'Opaque cursor from a previous nextCursor.';
      const limitText = '1-100, default 50.';
      for (const name of [
        'omnara_list_projects',
        'omnara_list_resources',
        'omnara_list_agents',
        'omnara_get_agent',
        'omnara_launch_agent',
        'omnara_send_message',
        'omnara_cancel_agent',
        'omnara_archive_agent',
        'omnara_read_timeline',
        'omnara_interactions',
        'omnara_artifact',
        'omnara_memory_stores',
        'omnara_memory_files',
      ]) {
        expect(propDescription(name, 'orgId'), `${name}.orgId`).toBe(orgText);
      }
      expect(propDescription('omnara_watch_agent', 'orgId')).toBe(
        'Organization ID (org_...); start action only. Overrides defaultOrgId; else the configured default or the only visible organization.',
      );
      for (const name of [
        'omnara_list_agents',
        'omnara_get_agent',
        'omnara_launch_agent',
        'omnara_send_message',
        'omnara_cancel_agent',
        'omnara_archive_agent',
        'omnara_read_timeline',
        'omnara_interactions',
        'omnara_artifact',
        'omnara_memory_stores',
        'omnara_memory_files',
      ]) {
        expect(propDescription(name, 'projectId'), `${name}.projectId`).toBe(projectText);
      }
      expect(propDescription('omnara_watch_agent', 'projectId')).toBe(
        'Project ID (proj_...); start action only. Overrides defaultProjectId; find one with omnara_list_projects.',
      );
      expect(propDescription('omnara_list_resources', 'projectId')).toBe(
        'Project ID (proj_...). Overrides defaultProjectId; required for agent_profiles and machines; find one with omnara_list_projects.',
      );
      for (const name of [
        'omnara_list_projects',
        'omnara_list_resources',
        'omnara_list_agents',
        'omnara_interactions',
        'omnara_memory_stores',
        'omnara_memory_files',
      ]) {
        expect(propDescription(name, 'cursor'), `${name}.cursor`).toBe(cursorText);
        expect(propDescription(name, 'limit'), `${name}.limit`).toBe(limitText);
      }
      expect(propDescription('omnara_read_timeline', 'limit')).toBe('1-50, default 50.');
      expect(propDescription('omnara_artifact', 'limit')).toBe(
        '1-50 events, default 50; list_from_timeline only.',
      );
      expect(propDescription('omnara_launch_agent', 'profile')).toBe(
        'Agent profile ID (aprf_...) to launch; list with omnara_list_resources resource "agent_profiles".',
      );
      expect(propDescription('omnara_get_agent', 'agentId')).toBe(
        'Agent ID (agt_...) to read; find one with omnara_list_agents.',
      );
    } finally {
      await mounted.fiber.dispose();
    }
  });
});
