import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets, registerEphemeralSecret } from '../src/redact.js';
import { mapInteraction, registerInteractionTools } from '../src/tools/interactions.js';
import {
  CREATED,
  ORG_A,
  ORG_DEFAULT,
  PAT,
  PROJ_A,
  PROJ_DEFAULT,
  UPDATED,
  createHarness,
  createRecordingFetch,
  execFor,
  expectAborted,
  jsonResponse,
  pathAndQuery,
  renderText,
  validateOutput,
} from './helpers/omnara-tools.js';
import type { HarnessOptions } from './helpers/omnara-tools.js';
import {
  createFakeClock,
  createFakeOpenStream,
  flush,
  modelOutputEvent,
  toolCallUpdate,
} from './helpers/stream.js';

const AGT_A = 'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const AGT_B = 'agt_bbbbbbbbbbbbbbbbbbbbbbbbbb';
const INT_A = 'int_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const INT_B = 'int_bbbbbbbbbbbbbbbbbbbbbbbbbb';
const TC_A = 'tcl_aaaaaaaaaaaaaaaaaaaaaaaaaa';

const DEFAULT_CONFIG = Config({
  defaultOrgId: ORG_DEFAULT,
  defaultProjectId: PROJ_DEFAULT,
});

function createInteractionHarness(options: HarnessOptions = {}) {
  return createHarness(registerInteractionTools, {
    config: DEFAULT_CONFIG,
    ...options,
  });
}

function interactionFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: INT_A,
    org_id: ORG_A,
    project_id: PROJ_A,
    agent_id: AGT_A,
    tool_call_id: TC_A,
    tool_name: 'bash',
    agent_name: 'Builder',
    subagent_key: 'sub-1',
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

function expectedInteraction(overrides: Record<string, unknown> = {}) {
  return {
    id: INT_A,
    orgId: ORG_A,
    projectId: PROJ_A,
    agentId: AGT_A,
    toolCallId: TC_A,
    toolName: 'bash',
    agentName: 'Builder',
    subagentKey: 'sub-1',
    interactionKind: 'permission',
    state: 'open',
    request: {
      title: 'Allow command?',
      context: [{ label: 'cwd', value: '/workspace' }],
      questions: [
        {
          prompt: 'Approve the command?',
          multiple: false,
          options: [
            { label: 'Allow', allowsText: false },
            { label: 'Deny', allowsText: true },
          ],
        },
      ],
    },
    createdAt: CREATED,
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
  clearEphemeralSecrets();
});

describe('omnara_interactions metadata', () => {
  it('registers one tool with list-only concurrency safety, finite timeout, and pure presenters', () => {
    const harness = createInteractionHarness();
    expect(harness.register).toHaveBeenCalledTimes(1);
    const tool = harness.byName.get('omnara_interactions')!;
    expect(tool).toBeDefined();
    expect(tool.isConcurrencySafe?.({ action: 'list' })).toBe(true);
    expect(tool.isConcurrencySafe?.({ action: 'resolve' })).toBe(false);
    expect(tool.isConcurrencySafe?.({ action: 42 })).toBe(false);
    expect(tool.isConcurrencySafe?.({})).toBe(false);
    expect(tool.timeoutMs).toBe(30_000);
    expect(Number.isFinite(tool.timeoutMs)).toBe(true);
    expect(typeof tool.presentCall).toBe('function');
    expect(typeof tool.presentResult).toBe('function');
    expect(tool.description.length).toBeGreaterThan(20);
    for (const word of ['sdk.', 'listAgentInteractions', 'listProjectInteractions', 'resolveAgentInteraction']) {
      expect(tool.description).not.toContain(word);
    }
    expect(tool.description).toMatch(/subagents/i);
    expect(tool.description).toMatch(/gated mutation/i);
    const props = (tool.parameters as { properties?: Record<string, { description?: string }> })
      .properties ?? {};
    expect(props.action?.description).toMatch(/list|resolve/i);
    expect(props.action?.description).toMatch(/subagent/i);
    expect(props.action?.description).toMatch(/requires agentId and interactionId/i);
    expect(props.answers?.description).toMatch(/resolve/i);
    expect(props.answers?.description).toMatch(/option/i);
  });
});

describe('omnara_interactions list', () => {
  it('lists agent interactions with include_subagents, filters, and pagination', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/interactions`);
      expect(query.get('include_subagents')).toBe('true');
      expect(query.get('state')).toBe('open');
      expect(query.get('cursor')).toBe('cur_in');
      expect(query.get('limit')).toBe('25');
      return jsonResponse({ data: [interactionFixture()], next_cursor: 'next_in' });
    });
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    const result = (await tool.execute(
      {
        action: 'list',
        orgId: ORG_A,
        projectId: PROJ_A,
        agentId: AGT_A,
        state: 'open',
        cursor: 'cur_in',
        limit: 25,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      action: 'list',
      source: 'agent',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      includeSubagents: true,
      interactions: [expectedInteraction()],
      nextCursor: 'next_in',
      truncated: false,
    });
  });

  it('lists project interactions with project-only filters and no include_subagents', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/interactions`);
      expect(query.get('interaction_kind')).toBe('question');
      expect(query.get('agent_profile_id')).toBe('aprf_aaaaaaaaaaaaaaaaaaaaaaaaaa');
      expect(query.get('cursor')).toBe('cur_proj');
      expect(query.get('limit')).toBe('10');
      expect(query.get('include_subagents')).toBeNull();
      expect(query.get('state')).toBeNull();
      return jsonResponse({ data: [interactionFixture({ interaction_kind: 'question' })], next_cursor: null });
    });
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    const result = (await tool.execute(
      {
        action: 'list',
        orgId: ORG_A,
        projectId: PROJ_A,
        interactionKind: 'question',
        agentProfileId: 'aprf_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        cursor: 'cur_proj',
        limit: 10,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      action: 'list',
      source: 'project',
      orgId: ORG_A,
      projectId: PROJ_A,
      interactions: [
        expectedInteraction({
          interactionKind: 'question',
        }),
      ],
      nextCursor: null,
      truncated: false,
    });
  });

  it('bounds form context, questions, options, and resolution answers at 20 each', async () => {
    const context = Array.from({ length: 21 }, (_, index) => ({
      label: `ctx-${index}`,
      value: `value-${index}`,
    }));
    const questions = Array.from({ length: 21 }, (_, questionIndex) => ({
      prompt: `Question ${questionIndex}?`,
      multiple: questionIndex % 2 === 0,
      options: Array.from({ length: 21 }, (_, optionIndex) => ({
        label: `Option ${questionIndex}-${optionIndex}`,
        allows_text: optionIndex % 2 === 0,
      })),
    }));
    const answers = Array.from({ length: 25 }, (_, index) => ({
      option_indices: [index % 3],
      text: `answer-${index}`,
    }));
    const raw = interactionFixture({
      state: 'resolved',
      request: { title: 'Huge form', context, questions },
      resolution: { answers },
    });
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ data: [raw], next_cursor: null }),
    );
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    for (const args of [
      { action: 'list', agentId: AGT_A },
      { action: 'list', projectId: PROJ_A },
    ]) {
      const result = (await tool.execute(args as never, execFor())) as Record<string, unknown>;
      validateOutput(tool, result);
      const interactions = result.interactions as Array<{
        request: {
          context?: unknown[];
          questions: Array<{ options: unknown[] }>;
        };
        resolution?: { answers: unknown[] };
      }>;
      expect(interactions).toHaveLength(1);
      expect(interactions[0]!.request.context).toHaveLength(20);
      expect(interactions[0]!.request.questions).toHaveLength(20);
      for (const question of interactions[0]!.request.questions) {
        expect(question.options).toHaveLength(20);
      }
      expect(interactions[0]!.resolution?.answers).toHaveLength(20);
      expect(result.truncated, String(args.agentId ?? 'project')).toBe(true);
    }
  });

  it('pins each form cap independently on agent/project lists and resolve', async () => {
    const normalQuestion = {
      prompt: 'Normal?',
      multiple: false,
      options: [{ label: 'Ok', allows_text: false }],
    };
    const contextOnly = interactionFixture({
      request: {
        title: 'Context only',
        context: Array.from({ length: 21 }, (_, index) => ({
          label: `ctx-${index}`,
          value: `value-${index}`,
        })),
        questions: [normalQuestion],
      },
    });
    const questionsOnly = interactionFixture({
      request: {
        title: 'Questions only',
        questions: Array.from({ length: 21 }, (_, index) => ({
          prompt: `Question ${index}?`,
          multiple: false,
          options: [{ label: 'A', allows_text: false }],
        })),
      },
    });
    const optionsOnly = interactionFixture({
      request: {
        title: 'Options only',
        questions: [
          normalQuestion,
          {
            prompt: 'Many options?',
            multiple: false,
            options: Array.from({ length: 21 }, (_, index) => ({
              label: `Option ${index}`,
              allows_text: false,
            })),
          },
        ],
      },
    });
    const cases = [
      { raw: contextOnly, context: 20, questions: 1, optionCounts: [1] },
      { raw: questionsOnly, context: undefined, questions: 20, optionCounts: Array(20).fill(1) },
      { raw: optionsOnly, context: undefined, questions: 2, optionCounts: [1, 20] },
    ] as const;

    for (const testCase of cases) {
      const { fetchImpl } = createRecordingFetch(() =>
        jsonResponse({ data: [testCase.raw], next_cursor: null }),
      );
      const harness = createInteractionHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_interactions')!;
      for (const args of [
        { action: 'list', agentId: AGT_A },
        { action: 'list', projectId: PROJ_A },
      ]) {
        const result = (await tool.execute(args as never, execFor())) as Record<string, unknown>;
        validateOutput(tool, result);
        const mapped = (
          result.interactions as Array<{
            request: { context?: unknown[]; questions: Array<{ options: unknown[] }> };
          }>
        )[0]!;
        if (testCase.context === undefined) {
          expect(mapped.request.context, testCase.raw.request.title).toBeUndefined();
        } else {
          expect(mapped.request.context, testCase.raw.request.title).toHaveLength(
            testCase.context,
          );
        }
        expect(mapped.request.questions).toHaveLength(testCase.questions);
        expect(mapped.request.questions.map((question) => question.options.length)).toEqual(
          testCase.optionCounts,
        );
        expect(result.truncated, `${testCase.raw.request.title} ${String(args.agentId)}`).toBe(true);
      }
    }

    const resolvedContext = {
      ...contextOnly,
      state: 'resolved',
    };
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(resolvedContext));
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;
    const resolved = (await tool.execute(
      {
        action: 'resolve',
        agentId: AGT_A,
        interactionId: INT_A,
        answers: [{ optionIndices: [0] }],
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, resolved);
    const interaction = resolved.interaction as {
      request: { context?: unknown[]; questions: unknown[] };
    };
    expect(interaction.request.context).toHaveLength(20);
    expect(interaction.request.questions).toHaveLength(1);
    expect(resolved.truncated).toBe(true);
  });

  it('flags truncated on agent and project lists when resolution answers exceed 20', async () => {
    const raw = interactionFixture({
      state: 'resolved',
      resolution: {
        answers: Array.from({ length: 25 }, (_, index) => ({
          option_indices: [index % 2],
          text: `answer-${index}`,
        })),
      },
    });
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ data: [raw], next_cursor: null }),
    );
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    for (const args of [
      { action: 'list', agentId: AGT_A },
      { action: 'list', projectId: PROJ_A },
    ]) {
      const result = (await tool.execute(args as never, execFor())) as Record<string, unknown>;
      validateOutput(tool, result);
      const interactions = result.interactions as Array<{
        resolution?: { answers: unknown[] };
      }>;
      expect(interactions[0]!.resolution?.answers).toHaveLength(20);
      expect(result.truncated).toBe(true);
    }
  });

  it('pins malformed interaction mapping defaults and skips invalid form entries', () => {
    const mapped = mapInteraction(
      {
        id: 42,
        org_id: null,
        project_id: undefined,
        agent_id: [],
        tool_call_id: {},
        interaction_kind: 'unknown-kind',
        state: 'unknown-state',
        request: {
          title: 123,
          context: [null, { label: 'ok', value: 'yes' }, { label: 9, value: 'bad' }],
          questions: [
            null,
            { prompt: 7, options: [null, { label: 'Keep' }, { label: 5 }] },
          ],
        },
        created_at: 99,
        tool_name: 5,
        agent_name: null,
        subagent_key: [],
        resolution: { answers: 'not-an-array' },
        resolved_by_input_id: 1,
        resolved_by_actor_id: 2,
        resolved_at: 3,
      },
      128,
    );
    expect(mapped).toEqual({
      id: '',
      orgId: '',
      projectId: '',
      agentId: '',
      toolCallId: '',
      interactionKind: 'permission',
      state: 'open',
      request: {
        title: '',
        context: [{ label: 'ok', value: 'yes' }],
        questions: [{ prompt: '', options: [{ label: 'Keep' }] }],
      },
      createdAt: '',
    });
    expect('toolName' in mapped).toBe(false);
    expect('agentName' in mapped).toBe(false);
    expect('subagentKey' in mapped).toBe(false);
    expect('resolution' in mapped).toBe(false);
    expect('resolvedByInputId' in mapped).toBe(false);
    expect('resolvedByActorId' in mapped).toBe(false);
    expect('resolvedAt' in mapped).toBe(false);
  });

  it('rejects answers on list before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    for (const args of [
      { action: 'list', agentId: AGT_A, answers: [{ optionIndices: [0] }] },
      { action: 'list', projectId: PROJ_A, answers: [] },
    ]) {
      await expect(tool.execute(args as never, execFor())).rejects.toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
      });
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('rejects project-only and agent-only filters before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    await expect(
      tool.execute({ action: 'list', state: 'open', projectId: PROJ_A }, execFor()),
    ).rejects.toMatchObject({ name: 'OmnaraInvalidArgumentError', code: 'omnara_invalid_argument' });
    await expect(
      tool.execute({ action: 'list', agentId: AGT_A, interactionKind: 'permission' }, execFor()),
    ).rejects.toMatchObject({ name: 'OmnaraInvalidArgumentError', code: 'omnara_invalid_argument' });
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('rejects out-of-range limits and bad cursors before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    for (const limit of [0, 101]) {
      await expect(
        tool.execute({ action: 'list', limit: limit as never }, execFor()),
      ).rejects.toMatchObject({ code: 'omnara_invalid_argument' });
    }
    for (const limit of [1.5, '10']) {
      await expect(
        tool.execute({ action: 'list', limit: limit as never }, execFor()),
      ).rejects.toThrow();
    }
    for (const cursor of ['', '   ', 'x'.repeat(1_025)]) {
      await expect(
        tool.execute({ action: 'list', cursor }, execFor()),
      ).rejects.toMatchObject({ code: 'omnara_invalid_argument' });
    }
    await expect(tool.execute({ action: 'bogus' }, execFor())).rejects.toThrow();
    await expect(tool.execute({ action: 7 }, execFor())).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });

  it('redacts echoed secrets and bounds interaction output by maxResponseBytes', async () => {
    const secretTitle = `Allow ${PAT} with Bearer ${PAT}`;
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({
        data: [
          interactionFixture({
            id: INT_A,
            request: {
              title: secretTitle,
              questions: [{ prompt: `Question ${PAT}`, options: [{ label: 'Yes' }] }],
            },
          }),
          interactionFixture({
            id: INT_B,
            request: {
              title: 'Second',
              questions: [{ prompt: 'Second question?', options: [{ label: 'Ok' }] }],
            },
          }),
        ],
        next_cursor: 'next_secret',
      }),
    );
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 800,
    });
    const harness = createInteractionHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    const result = (await tool.execute({ action: 'list', agentId: AGT_A }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    const json = JSON.stringify(result);
    expect(Buffer.byteLength(json, 'utf8')).toBeLessThanOrEqual(800);
    expect(json).not.toContain(PAT);
    expect(json).toContain('[REDACTED]');
    expect(result.truncated).toBe(true);
    expect(result.nextCursor).toBeNull();
    expect((result.interactions as unknown[]).length).toBeLessThan(2);

    const tight = createInteractionHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxRenderTextChars: 90,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    }).byName.get('omnara_interactions')!;
    const rendered = renderText(tight, { action: 'list' }, result, 90);
    expect(rendered.length).toBeLessThanOrEqual(90);
  });

  it('renders the first question prompt and labelled options for open interactions only', async () => {
    const resolved = interactionFixture({
      id: INT_B,
      state: 'resolved',
      request: {
        title: 'Already answered',
        questions: [
          {
            prompt: 'Hidden resolved question?',
            multiple: false,
            options: [{ label: 'Hidden option', allows_text: false }],
          },
        ],
      },
    });
    const openWithSecret = interactionFixture({
      request: {
        title: 'Allow command?',
        questions: [
          {
            prompt: `Approve ${PAT}?`,
            multiple: false,
            options: [
              { label: 'Allow', allows_text: false },
              { label: `Deny ${PAT}`, allows_text: true },
            ],
          },
        ],
      },
    });
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ data: [resolved, openWithSecret], next_cursor: null }),
    );
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;
    const result = (await tool.execute({ action: 'list', agentId: AGT_A }, execFor())) as Record<
      string,
      unknown
    >;
    const text = renderText(tool, { action: 'list' }, result, harness.config.maxRenderTextChars);
    expect(text).toContain(`Q: Approve [REDACTED]? [0=Allow | 1=Deny [REDACTED]]`);
    expect(text).not.toContain('Hidden resolved question?');
    expect(text).not.toContain(PAT);

    const tight = createInteractionHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxRenderTextChars: 60,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    }).byName.get('omnara_interactions')!;
    const bounded = renderText(tight, { action: 'list' }, result, 60);
    expect(bounded.length).toBeLessThanOrEqual(60);
    expect(bounded).toContain('[truncated]');
  });

  it('uses strict schemas that reject extra secret fields at every level', async () => {
    const harness = createInteractionHarness();
    const tool = harness.byName.get('omnara_interactions')!;
    const validList = {
      action: 'list',
      source: 'project',
      orgId: ORG_A,
      projectId: PROJ_A,
      interactions: [expectedInteraction()],
      nextCursor: null,
      truncated: false,
    };
    expect(validateJsonSchemaValue(tool.output.schema, validList)).toEqual([]);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...validList, secret: PAT }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...validList,
        interactions: [{ ...expectedInteraction(), secret: PAT }],
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...validList,
        interactions: [
          {
            ...expectedInteraction(),
            request: { ...expectedInteraction().request, secret: PAT },
          },
        ],
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...validList,
        interactions: [
          {
            ...expectedInteraction(),
            request: {
              ...expectedInteraction().request,
              questions: [
                {
                  ...expectedInteraction().request.questions[0],
                  options: [{ label: 'Allow', secret: PAT }],
                },
              ],
            },
          },
        ],
      }).length,
    ).toBeGreaterThan(0);
  });
});

describe('omnara_interactions resolve', () => {
  it('renders decoded chosen option labels, answer text, and the no-option fallback redacted and bounded', () => {
    const harness = createInteractionHarness();
    const tool = harness.byName.get('omnara_interactions')!;
    const value = {
      action: 'resolve',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      interactionId: INT_A,
      truncated: false,
      interaction: {
        id: INT_A,
        orgId: ORG_A,
        projectId: PROJ_A,
        agentId: AGT_A,
        toolCallId: TC_A,
        interactionKind: 'permission',
        state: 'resolved',
        request: {
          title: 'Allow command?',
          questions: [
            {
              prompt: 'Approve?',
              multiple: false,
              options: [
                { label: 'Allow', allowsText: false },
                { label: 'Deny', allowsText: true },
              ],
            },
          ],
        },
        resolution: {
          answers: [
            { optionIndices: [0], text: 'ship it' },
            { optionIndices: [1], text: `secret ${PAT}` },
            { optionIndices: [], text: 'no option' },
            { optionIndices: [7] },
            { optionIndices: [0, 7], text: 'mixed' },
            { optionIndices: [0, 1] },
          ],
        },
        createdAt: CREATED,
      },
    };
    const text = renderText(tool, { action: 'resolve' }, value, harness.config.maxRenderTextChars);
    expect(text).toContain('Answer 1: Allow — "ship it"');
    expect(text).toContain('Answer 2: Deny — "secret [REDACTED]"');
    expect(text).toContain('Answer 3: (no options selected) — "no option"');
    expect(text).toContain('Answer 4: option 7 (label unavailable)');
    expect(text).toContain('Answer 5: Allow, option 7 — "mixed"');
    expect(text).toContain('Answer 6: Allow, Deny');
    expect(text).not.toContain(PAT);

    const tight = createInteractionHarness({
      config: Config({
        defaultOrgId: ORG_DEFAULT,
        defaultProjectId: PROJ_DEFAULT,
        maxRenderTextChars: 30,
      }),
    }).byName.get('omnara_interactions')!;
    const bounded = renderText(tight, { action: 'resolve' }, value, 30);
    expect(bounded.length).toBeLessThanOrEqual(30);
    expect(bounded).toContain('[truncated]');
  });

  it('sends the real resolve request shape and returns the resolved interaction', async () => {
    const resolved = interactionFixture({
      state: 'resolved',
      resolution: { answers: [{ option_indices: [0], text: 'ship it' }] },
      resolved_by_input_id: 'ain_aaaaaaaaaaaaaaaaaaaaaaaaaa',
      resolved_by_actor_id: 'actr_aaaaaaaaaaaaaaaaaaaaaaaaaa',
      resolved_at: UPDATED,
    });
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(request.method).toBe('POST');
      expect(pathname).toBe(
        `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/interactions/${INT_A}/resolve`,
      );
      return jsonResponse(resolved);
    });
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    const result = (await tool.execute(
      {
        action: 'resolve',
        orgId: ORG_A,
        projectId: PROJ_A,
        agentId: AGT_A,
        interactionId: INT_A,
        answers: [{ optionIndices: [0], text: 'ship it' }],
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(await requests[0]!.json()).toEqual({
      answers: [{ option_indices: [0], text: 'ship it' }],
    });
    expect(result).toEqual({
      action: 'resolve',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      interactionId: INT_A,
      interaction: expectedInteraction({
        state: 'resolved',
        resolution: { answers: [{ optionIndices: [0], text: 'ship it' }] },
        resolvedByInputId: 'ain_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        resolvedByActorId: 'actr_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        resolvedAt: UPDATED,
      }),
      truncated: false,
    });
  });

  it('normalizes 409 conflicts with an actionable redacted interaction hint', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        { error: `Interaction already resolved by Bearer ${PAT}`, code: 'state_transition_conflict' },
        409,
      ),
    );
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    let caught: unknown;
    try {
      await tool.execute(
        {
          action: 'resolve',
          agentId: AGT_A,
          interactionId: INT_A,
          answers: [{ optionIndices: [0] }],
        },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 409, code: 'state_transition_conflict' });
    const message = (caught as Error).message;
    expect(message).toMatch(/already resolved|canceled/i);
    expect(message).toContain('omnara_interactions');
    expect(message).not.toContain(PAT);
    expect(message).toContain('[REDACTED]');
  });

  it('validates resolve arguments before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(interactionFixture()));
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    const base = {
      action: 'resolve',
      agentId: AGT_A,
      interactionId: INT_A,
      answers: [{ optionIndices: [0] }],
    };
    const invalidArgs: unknown[] = [
      { action: 'resolve', interactionId: INT_A, answers: [{ optionIndices: [0] }] },
      { ...base, agentId: '   ' },
      { action: 'resolve', agentId: AGT_A, answers: [{ optionIndices: [0] }] },
      { ...base, interactionId: '' },
      { action: 'resolve', agentId: AGT_A, interactionId: INT_A },
      { ...base, answers: [{ optionIndices: [-1] }] },
      { ...base, answers: [{ optionIndices: [0], text: '' }] },
    ];
    for (const args of invalidArgs) {
      await expect(tool.execute(args as never, execFor())).rejects.toMatchObject({
        code: 'omnara_invalid_argument',
      });
    }
    for (const args of [
      { ...base, agentId: undefined },
      { ...base, interactionId: undefined },
      { ...base, answers: undefined },
      { ...base, answers: 'yes' },
      { ...base, answers: [{ optionIndices: '0' }] },
      { ...base, answers: [{ optionIndices: [1.5] }] },
      { ...base, answers: [{ optionIndices: [0], text: 5 }] },
    ]) {
      await expect(tool.execute(args as never, execFor())).rejects.toThrow();
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('caps resolve output by maxResponseBytes even with long resolution answers', async () => {
    const longAnswers = Array.from({ length: 30 }, () => ({
      option_indices: [0],
      text: 'a'.repeat(500),
    }));
    const resolved = interactionFixture({
      state: 'resolved',
      resolution: { answers: longAnswers },
    });
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(resolved));
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 800,
    });
    const harness = createInteractionHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    const result = (await tool.execute(
      {
        action: 'resolve',
        agentId: AGT_A,
        interactionId: INT_A,
        answers: [{ optionIndices: [0] }],
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(800);
    expect(result.truncated).toBe(true);
    const interaction = result.interaction as {
      resolution?: { answers?: unknown[] };
      request: { questions: unknown[] };
    };
    expect(interaction.request.questions).toBeDefined();
    expect((interaction.resolution?.answers ?? []).length).toBeLessThanOrEqual(20);
  });

  it('caps mapped resolution answers at 20 and flags truncation', async () => {
    const answers = Array.from({ length: 25 }, (_, index) => ({
      option_indices: [index % 2],
      text: `answer-${index}`,
    }));
    const resolved = interactionFixture({
      state: 'resolved',
      resolution: { answers },
    });
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(resolved));
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;

    const result = (await tool.execute(
      {
        action: 'resolve',
        agentId: AGT_A,
        interactionId: INT_A,
        answers: [{ optionIndices: [0] }],
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    const interaction = result.interaction as {
      resolution?: { answers: unknown[] };
    };
    expect(interaction.resolution?.answers).toHaveLength(20);
    expect(result.truncated).toBe(true);
  });

  it('resolves credentials per call, forwards exec.signal, and normalizes redacted failures', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      if (request.url.includes('boom')) {
        return jsonResponse({ error: `no such interaction ${PAT}`, code: 'not_found' }, 404);
      }
      return jsonResponse(interactionFixture());
    });
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;
    const okArgs = {
      action: 'resolve',
      agentId: AGT_A,
      interactionId: INT_A,
      answers: [{ optionIndices: [0] }],
    };
    await tool.execute(okArgs, execFor());
    await tool.execute(okArgs, execFor());
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(2);

    await expect(
      tool.execute({ ...okArgs, interactionId: 'boom' }, execFor()),
    ).rejects.toMatchObject({ name: 'OmnaraApiError', status: 404, code: 'not_found' });

    const { fetchImpl: abortFetch, spy: abortSpy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const abortHarness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: abortFetch },
    });
    const abortTool = abortHarness.byName.get('omnara_interactions')!;
    const pre = new AbortController();
    pre.abort();
    await expectAborted(
      abortTool.execute({ action: 'list', agentId: AGT_A }, execFor(pre.signal)),
      'interactions list pre-abort',
    );
    expect(abortSpy).not.toHaveBeenCalled();
    expect(abortHarness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('rejects an already-aborted signal with AbortError before argument validation', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(interactionFixture()));
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;
    const borrow = new AbortController();
    borrow.abort();
    for (const args of [
      { action: 'list', limit: 0 },
      { action: 'resolve', agentId: AGT_A, interactionId: INT_A },
    ]) {
      await expectAborted(
        tool.execute(args as never, execFor(borrow.signal)),
        'interactions invalid args + abort',
      );
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('forwards an in-flight abort signal for list requests', async () => {
    const controller = new AbortController();
    const { fetchImpl, requests } = createRecordingFetch(
      () =>
        new Promise<Response>((_resolve, reject) => {
          setTimeout(() => controller.abort(), 1);
          const check = () => {
            if (controller.signal.aborted) reject(new DOMException('Aborted', 'AbortError'));
            else setTimeout(check, 1);
          };
          check();
        }),
    );
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;
    await expectAborted(
      tool.execute({ action: 'list', agentId: AGT_A }, execFor(controller.signal)),
      'interactions list in-flight abort',
    );
    expect(requests[0]?.signal.aborted).toBe(true);
  });

  it('forwards an in-flight abort signal to the HTTP request', async () => {
    const controller = new AbortController();
    const { fetchImpl, requests } = createRecordingFetch(
      () =>
        new Promise<Response>((_resolve, reject) => {
          setTimeout(() => controller.abort(), 1);
          const check = () => {
            if (controller.signal.aborted) reject(new DOMException('Aborted', 'AbortError'));
            else setTimeout(check, 1);
          };
          check();
        }),
    );
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;
    await expectAborted(
      tool.execute(
        {
          action: 'resolve',
          agentId: AGT_A,
          interactionId: INT_A,
          answers: [{ optionIndices: [0] }],
        },
        execFor(controller.signal),
      ),
      'interactions resolve in-flight abort',
    );
    expect(requests[0]?.signal.aborted).toBe(true);
  });

  it('redacts ephemeral secrets before truncating interaction prompts and resolution answers', async () => {
    const code = 'devcode_boundary_secret_1234567890';
    const unregister = registerEphemeralSecret(code);
    try {
      const body = `${'x'.repeat(30)}${code}${'y'.repeat(30)}`;
      expect(Buffer.byteLength(body, 'utf8')).toBeGreaterThan(40);
      const openFixture = interactionFixture({
        request: {
          title: 'Allow command?',
          questions: [
            {
              prompt: body,
              multiple: false,
              options: [{ label: 'Allow', allows_text: false }],
            },
          ],
        },
      });
      const resolvedFixture = interactionFixture({
        state: 'resolved',
        request: {
          title: 'Allow command?',
          questions: [
            {
              prompt: 'Approve?',
              multiple: false,
              options: [{ label: 'Allow', allows_text: false }],
            },
          ],
        },
        resolution: { answers: [{ option_indices: [0], text: body }] },
      });
      const { fetchImpl } = createRecordingFetch((request) => {
        const { pathname } = pathAndQuery(request);
        if (pathname.endsWith(`/interactions/${INT_A}/resolve`)) {
          return jsonResponse(resolvedFixture);
        }
        return jsonResponse({ data: [openFixture], next_cursor: null });
      });
      const config = Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxEventTextBytes: 40,
        maxResponseBytes: 10_000,
      });
      const harness = createInteractionHarness({
        config,
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_interactions')!;

      const listResult = (await tool.execute(
        { action: 'list', agentId: AGT_A },
        execFor(),
      )) as {
        interactions: Array<{ request: { questions: Array<{ prompt: string }> } }>;
      };
      validateOutput(tool, listResult);
      const prompt = listResult.interactions[0]!.request.questions[0]!.prompt;
      expect(prompt).toContain('[REDACTED]');
      expect(prompt).not.toContain('devcode_');
      expect(JSON.stringify(listResult)).not.toContain(code);

      const resolveResult = (await tool.execute(
        {
          action: 'resolve',
          agentId: AGT_A,
          interactionId: INT_A,
          answers: [{ optionIndices: [0] }],
        },
        execFor(),
      )) as { interaction: { resolution?: { answers: Array<{ text?: string }> } } };
      validateOutput(tool, resolveResult);
      const answerText = resolveResult.interaction.resolution!.answers[0]!.text;
      expect(answerText).toContain('[REDACTED]');
      expect(answerText).not.toContain('devcode_');
      expect(JSON.stringify(resolveResult)).not.toContain(code);
    } finally {
      unregister();
    }
  });
});

describe('omnara_interactions truncation honesty', () => {
  it('reports omitted context, question, option, and answer counts in results and renders', async () => {
    const hugeForm = {
      title: 'Big form',
      context: Array.from({ length: 22 }, (_, index) => ({
        label: `ctx-${index}`,
        value: `value-${index}`,
      })),
      questions: Array.from({ length: 22 }, (_, questionIndex) => ({
        prompt: `Question ${questionIndex}?`,
        options: Array.from({ length: 21 }, (_, optionIndex) => ({
          label: `Option ${questionIndex}-${optionIndex}`,
          allows_text: false,
        })),
      })),
    };
    const openRaw = interactionFixture({ id: INT_A, request: hugeForm });
    const resolvedRaw = interactionFixture({
      id: INT_B,
      state: 'resolved',
      request: hugeForm,
      resolution: {
        answers: Array.from({ length: 22 }, (_, index) => ({
          option_indices: [0],
          text: `answer-${index}`,
        })),
      },
    });
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ data: [openRaw, resolvedRaw], next_cursor: null }),
    );
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;
    const result = (await tool.execute(
      { action: 'list', projectId: PROJ_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    const interactions = result.interactions as Array<{
      request: {
        omittedContext?: number;
        omittedQuestions?: number;
        questions: Array<{ omittedOptions?: number }>;
      };
      resolution?: { omittedAnswers?: number };
    }>;
    expect(interactions[0]!.request.omittedContext).toBe(2);
    expect(interactions[0]!.request.omittedQuestions).toBe(2);
    expect(interactions[0]!.request.questions.every((q) => q.omittedOptions === 1)).toBe(true);
    expect(interactions[1]!.resolution?.omittedAnswers).toBe(2);

    const rendered = renderText(
      tool,
      { action: 'list', projectId: PROJ_A },
      result,
      harness.config.maxRenderTextChars,
    );
    expect(rendered).toContain('(22 more context items omitted)');
    expect(rendered).toContain('(21 more questions omitted)');
    expect(rendered).toContain('(1 more options omitted)');
    expect(rendered).toContain('(20 more options omitted)');
    expect(rendered).toContain('(22 more answers omitted)');

    const resolveBlocks = tool.output.render(
      { action: 'resolve' },
      {
        action: 'resolve',
        orgId: ORG_A,
        projectId: PROJ_A,
        agentId: AGT_A,
        interactionId: INT_B,
        interaction: (() => {
          const map = mapInteraction(resolvedRaw, harness.config.maxEventTextBytes);
          return map;
        })(),
        truncated: true,
      } as never,
    );
    const resolveText = Array.isArray(resolveBlocks)
      ? resolveBlocks.map((block) => (block.type === 'text' ? block.text : '')).join('')
      : '';
    expect(resolveText).toContain('(22 more context items omitted)');
    expect(resolveText).toContain('(22 more questions omitted)');
    expect(resolveText).toContain('(20 more options omitted)');
    expect(resolveText).toContain('(2 more answers omitted)');
    harness.dispose();
  });
});


describe('v0.5.0 review round 1 interactions budget fixes', () => {
  it('preserves and increments omittedAnswers when answer budget trimming shrinks 22 large answers', async () => {
    const answers = Array.from({ length: 22 }, (_, index) => ({
      option_indices: [0],
      text: `${index}-${'A'.repeat(600)}`,
    }));
    const resolved = interactionFixture({
      state: 'resolved',
      resolution: { answers },
    });
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(resolved));
    const harness = createInteractionHarness({
      config: Config({
        defaultOrgId: ORG_DEFAULT,
        defaultProjectId: PROJ_DEFAULT,
        maxResponseBytes: 1_600,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;
    const result = (await tool.execute(
      {
        action: 'resolve',
        agentId: AGT_A,
        interactionId: INT_A,
        answers: [{ optionIndices: [0] }],
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(1_600);
    const interaction = result.interaction as {
      resolution?: { answers: unknown[]; omittedAnswers?: number };
    };
    const keptAnswers = interaction.resolution?.answers.length ?? 0;
    const omittedAnswers = interaction.resolution?.omittedAnswers ?? 0;
    expect(keptAnswers).toBeGreaterThan(0);
    expect(keptAnswers).toBeLessThan(22);
    expect(omittedAnswers).toBeGreaterThanOrEqual(2);
    expect(keptAnswers + omittedAnswers).toBe(22);
    const text = renderText(
      tool,
      { action: 'resolve' },
      result,
      harness.config.maxRenderTextChars,
    );
    expect(text).toContain(`(${omittedAnswers} more answers omitted)`);
    harness.dispose();
  });

  it('increments omittedContext/omittedQuestions/omittedOptions when resolve cap drops fields', async () => {
    const context = Array.from({ length: 20 }, (_, index) => ({
      label: `ctx-${index}`,
      value: `v-${'x'.repeat(200)}`,
    }));
    const questions = Array.from({ length: 20 }, (_, index) => ({
      prompt: `q-${'y'.repeat(200)}`,
      options: [{ label: `Option ${index}`, allows_text: false }],
    }));
    const resolved = interactionFixture({
      state: 'resolved',
      request: { title: 'Budget form', context, questions },
      resolution: { answers: [{ option_indices: [0], text: 'ok' }] },
    });
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(resolved));
    const harness = createInteractionHarness({
      config: Config({
        defaultOrgId: ORG_DEFAULT,
        defaultProjectId: PROJ_DEFAULT,
        maxResponseBytes: 1_000,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;
    const result = (await tool.execute(
      {
        action: 'resolve',
        agentId: AGT_A,
        interactionId: INT_A,
        answers: [{ optionIndices: [0] }],
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(1_000);
    const interaction = result.interaction as {
      request: {
        context?: unknown[];
        omittedContext?: number;
        questions: unknown[];
        omittedQuestions?: number;
        omittedOptions?: number;
      };
    };
    expect(interaction.request.context).toBeUndefined();
    expect(interaction.request.omittedContext).toBe(20);
    expect(interaction.request.questions.length).toBeLessThan(20);
    expect(interaction.request.omittedQuestions).toBe(20 - interaction.request.questions.length);
    expect(interaction.request.omittedOptions).toBeGreaterThanOrEqual(
      20 - interaction.request.questions.length,
    );
    const text = renderText(
      tool,
      { action: 'resolve' },
      result,
      harness.config.maxRenderTextChars,
    );
    expect(text).toContain('(20 more context items omitted)');
    expect(text).toContain(
      `(${(interaction.request.omittedQuestions ?? 0) + interaction.request.questions.length} more questions omitted)`,
    );
    expect(text).toContain(
      `(${interaction.request.omittedOptions} more options omitted)`,
    );
    harness.dispose();
  });

  it('emits option markers for resolved/canceled list rows when omittedOptions exist', async () => {
    const resolved = interactionFixture({
      id: INT_A,
      state: 'resolved',
      request: {
        title: 'Resolved with caps',
        questions: [
          {
            prompt: 'Pick?',
            options: Array.from({ length: 21 }, (_, index) => ({
              label: `Option ${index}`,
              allows_text: false,
            })),
          },
        ],
      },
      resolution: { answers: [{ option_indices: [0], text: 'ok' }] },
    });
    const canceled = interactionFixture({
      id: INT_B,
      state: 'canceled',
      request: {
        title: 'Canceled with caps',
        questions: [
          {
            prompt: 'Pick?',
            options: Array.from({ length: 22 }, (_, index) => ({
              label: `Option ${index}`,
              allows_text: false,
            })),
          },
        ],
      },
    });
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ data: [resolved, canceled], next_cursor: null }),
    );
    const harness = createInteractionHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_interactions')!;
    const result = (await tool.execute(
      { action: 'list', projectId: PROJ_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    const text = renderText(
      tool,
      { action: 'list', projectId: PROJ_A },
      result,
      harness.config.maxRenderTextChars,
    );
    expect(text).toContain('(1 more options omitted)');
    expect(text).toContain('(2 more options omitted)');
    expect(text).not.toContain('Q: Pick?');
    harness.dispose();
  });
});

describe('v0.8.0 interactions includeSubagents option', () => {
  it('defaults includeSubagents to true and allows explicit false for agent lists', async () => {
    for (const includeSubagents of [undefined, true, false] as const) {
      const { fetchImpl, requests } = createRecordingFetch((request) => {
        const { query } = pathAndQuery(request);
        expect(query.get('include_subagents')).toBe(includeSubagents === false ? 'false' : 'true');
        return jsonResponse({
          data: [interactionFixture()],
          next_cursor: null,
        });
      });
      const harness = createInteractionHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_interactions')!;
      const result = await tool.execute(
        {
          action: 'list',
          agentId: AGT_A,
          ...(includeSubagents !== undefined ? { includeSubagents } : {}),
        },
        execFor(),
      );
      validateOutput(tool, result);
      expect(requests).toHaveLength(1);
      expect(result).toMatchObject({
        action: 'list',
        source: 'agent',
        includeSubagents: includeSubagents ?? true,
      });
      const rendered = renderText(tool, {}, result, 4_096);
      if (includeSubagents === false) {
        expect(rendered).toContain('(excluding subagents)');
      } else {
        expect(rendered).toContain('(including subagents)');
      }
    }
  });

  it('rejects includeSubagents on project-wide lists and resolve before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createInteractionHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_interactions')!;
    for (const args of [
      { action: 'list', projectId: PROJ_A, includeSubagents: false },
      { action: 'resolve', agentId: AGT_A, interactionId: INT_A, answers: [], includeSubagents: true },
      { action: 'list', agentId: AGT_A, includeSubagents: 'yes' },
    ]) {
      let caught: unknown;
      try {
        await tool.execute(args, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, JSON.stringify(args)).toBeInstanceOf(Error);
      expect((caught as Error).name, JSON.stringify(args)).toMatch(
        /OmnaraInvalidArgumentError|ToolArgsError/,
      );
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });
});


function createReconcileHarness(
  handler: (request: Request) => Response | Promise<Response>,
  options: { startWatch?: boolean } = {},
) {
  const fakeStream = createFakeOpenStream();
  const clock = createFakeClock();
  const recorder = createRecordingFetch(handler);
  const harness = createInteractionHarness({
    stored: { value: PAT, source: 'file' },
    deps: {
      fetch: recorder.fetchImpl,
      openAgentEventStream: fakeStream.open as never,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    },
  });
  if (options.startWatch !== false) {
    harness.service.streamHub.startWatch({
      client: {} as never,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      afterSequence: 0,
      explicitAfterSequence: true,
    });
  }
  return { harness, fakeStream, clock, recorder };
}

function startDirectWatch(harness: ReturnType<typeof createInteractionHarness>) {
  harness.service.streamHub.startWatch({
    client: {} as never,
    orgId: ORG_A,
    projectId: PROJ_A,
    agentId: AGT_A,
    afterSequence: 0,
    explicitAfterSequence: true,
  });
}

describe('v0.9.1 dogfooding regression: authoritative interaction reconciliation', () => {

  it('clears a stale pending flag when a complete agent-scope list reports zero open interactions', async () => {
    const { harness, fakeStream } = createReconcileHarness(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    fakeStream.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    const tool = harness.byName.get('omnara_interactions')!;
    const result = (await tool.execute(
      { action: 'list', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result.interactions).toEqual([]);
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(false);
    harness.service.dispose();
    harness.dispose();
  });

  it('keeps the warning when the authoritative list still reports an open interaction for the agent', async () => {
    const { harness } = createReconcileHarness(() =>
      jsonResponse({ data: [interactionFixture()], next_cursor: null }),
    );
    const tool = harness.byName.get('omnara_interactions')!;
    const result = (await tool.execute(
      { action: 'list', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    expect((result.interactions as unknown[]).length).toBe(1);
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    harness.service.dispose();
    harness.dispose();
  });

  it('only reconciles complete agent-scope open lists, never paginated, cursor, filtered, or project-wide listings', async () => {
    const { harness, fakeStream } = createReconcileHarness((request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith('/interactions') && !url.pathname.includes(`/agents/${AGT_A}/`)) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      if (url.searchParams.get('state') === 'resolved') {
        return jsonResponse({ data: [], next_cursor: null });
      }
      if (url.searchParams.get('cursor') === 'next_in') {
        return jsonResponse({ data: [], next_cursor: null });
      }
      if (url.searchParams.get('include_subagents') === 'false') {
        return jsonResponse({ data: [], next_cursor: null });
      }
      return jsonResponse({ data: [], next_cursor: 'next_in' });
    });
    fakeStream.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    const tool = harness.byName.get('omnara_interactions')!;

    await tool.execute({ action: 'list', agentId: AGT_A }, execFor()); // next_cursor page
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    await tool.execute({ action: 'list', agentId: AGT_A, cursor: 'next_in' }, execFor());
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    await tool.execute(
      { action: 'list', agentId: AGT_A, state: 'resolved' },
      execFor(),
    );
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    await tool.execute(
      { action: 'list', agentId: AGT_A, includeSubagents: false },
      execFor(),
    );
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    await tool.execute({ action: 'list' }, execFor());
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    harness.service.dispose();
    harness.dispose();
  });

  it('keeps the warning for open subagent interactions and never trusts a root-only list', async () => {
    const openSubagent = interactionFixture({
      id: INT_B,
      agent_id: AGT_B,
      parent_agent_id: AGT_A,
      tool_call_id: 'tcl_bbbbbbbbbbbbbbbbbbbbbbbbbb',
    });
    const { harness } = createReconcileHarness((request) => {
      const url = new URL(request.url);
      if (url.searchParams.get('include_subagents') === 'false') {
        return jsonResponse({ data: [], next_cursor: null });
      }
      return jsonResponse({ data: [openSubagent], next_cursor: null });
    });
    const tool = harness.byName.get('omnara_interactions')!;

    // A subagent-inclusive complete list with one open subagent interaction sets/keeps the warning.
    await tool.execute({ action: 'list', agentId: AGT_A }, execFor());
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    // A root-only listing cannot prove subagents have no open interactions.
    await tool.execute(
      { action: 'list', agentId: AGT_A, includeSubagents: false },
      execFor(),
    );
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    harness.service.dispose();
    harness.dispose();
  });

  it('clears pendingInteraction after a successful resolve of the tracked open interaction', async () => {
    const { harness, fakeStream } = createReconcileHarness(() =>
      jsonResponse(interactionFixture({ state: 'resolved', resolved_at: UPDATED })),
    );
    fakeStream.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    const tool = harness.byName.get('omnara_interactions')!;
    const resolved = (await tool.execute(
      {
        action: 'resolve',
        agentId: AGT_A,
        interactionId: INT_A,
        answers: [{ optionIndices: [0] }],
      },
      execFor(),
    )) as Record<string, unknown>;
    expect(resolved).toMatchObject({ action: 'resolve', interactionId: INT_A });
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(false);
    harness.service.dispose();
    harness.dispose();
  });
});

describe('v0.9.1 fix round 1: authoritative reconciliation race, ownership, and awaiting latches', () => {
  it('carries tool_call_id ownership from authoritative open entries so the owning tool_result clears them', async () => {
    const open = interactionFixture();
    const { harness, fakeStream } = createReconcileHarness(() =>
      jsonResponse({ data: [open], next_cursor: null }),
    );
    const tool = harness.byName.get('omnara_interactions')!;
    await tool.execute({ action: 'list', agentId: AGT_A }, execFor());
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    fakeStream.stream().push({
      ...modelOutputEvent(1, [{ type: 'text', text: 'tool output' }]),
      event_kind: 'tool_result',
      tool_call_id: TC_A,
      outcome: 'succeeded',
    } as never);
    await flush();
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(false);
    harness.service.dispose();
    harness.dispose();
  });

  it('authoritative empty list clears explicit open ids without wiping an id-less awaiting latch', async () => {
    const { harness, fakeStream } = createReconcileHarness(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    fakeStream.stream().push(toolCallUpdate('awaiting_permission'));
    await flush();
    const tool = harness.byName.get('omnara_interactions')!;
    await tool.execute({ action: 'list', agentId: AGT_A }, execFor());
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);

    fakeStream.stream().push(toolCallUpdate('running'));
    await flush();
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(false);

    fakeStream.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    await tool.execute({ action: 'list', agentId: AGT_A }, execFor());
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(false);
    harness.service.dispose();
    harness.dispose();
  });

  it('skips a stale authoritative list snapshot when a newer open interaction arrives in flight', async () => {
    let release: ((response: Response) => void) | undefined;
    let calls = 0;
    const { harness, fakeStream } = createReconcileHarness(() => {
      calls += 1;
      if (calls === 1) {
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }
      return jsonResponse({ data: [], next_cursor: null });
    });
    const tool = harness.byName.get('omnara_interactions')!;
    fakeStream.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    const listing = tool.execute({ action: 'list', agentId: AGT_A }, execFor());
    for (let attempt = 0; attempt < 20 && release === undefined; attempt += 1) await flush();

    // A newer open interaction arrives while the list request is in flight.
    fakeStream.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_B,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    release?.(jsonResponse({ data: [], next_cursor: null }));
    await listing;
    // The stale empty snapshot must not clear the newer in-flight open interaction.
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);

    // A fresh complete listing (current revision) clears explicit open ids.
    await tool.execute({ action: 'list', agentId: AGT_A }, execFor());
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(false);
    harness.service.dispose();
    harness.dispose();
  });
});

describe('v0.9.1 fix round 2: no-watch capture guard and revision bump precision', () => {
  it('skips a no-watch authoritative snapshot once a watch and pending frame start in flight', async () => {
    let release: ((response: Response) => void) | undefined;
    const { harness, fakeStream } = createReconcileHarness(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
      { startWatch: false },
    );
    const tool = harness.byName.get('omnara_interactions')!;
    expect(harness.service.streamHub.pendingRevision(AGT_A)).toBeUndefined();
    const listing = tool.execute({ action: 'list', agentId: AGT_A }, execFor());
    for (let attempt = 0; attempt < 20 && release === undefined; attempt += 1) await flush();
    // A watch starts and a pending open frame lands while the request is in flight.
    startDirectWatch(harness);
    fakeStream.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    release?.(jsonResponse({ data: [], next_cursor: null }));
    await listing;
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    harness.service.dispose();
    harness.dispose();
  });

  it('applies a no-watch authoritative snapshot to a clean watch started in flight', async () => {
    const open = interactionFixture();
    let release: ((response: Response) => void) | undefined;
    let calls = 0;
    const { harness } = createReconcileHarness(
      () => {
        calls += 1;
        if (calls === 1) {
          return new Promise<Response>((resolve) => {
            release = resolve;
          });
        }
        if (calls === 2) {
          return new Promise<Response>((resolve) => {
            release = resolve;
          });
        }
        return jsonResponse({ data: [], next_cursor: null });
      },
      { startWatch: false },
    );
    const tool = harness.byName.get('omnara_interactions')!;
    const listing = tool.execute({ action: 'list', agentId: AGT_A }, execFor());
    for (let attempt = 0; attempt < 20 && release === undefined; attempt += 1) await flush();
    // Watch starts clean while the no-watch-captured request is in flight.
    startDirectWatch(harness);
    release?.(jsonResponse({ data: [open], next_cursor: null }));
    await listing;
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);

    // A fresh (post-capture) authoritative empty list clears it.
    const clearing = tool.execute({ action: 'list', agentId: AGT_A }, execFor());
    for (let attempt = 0; attempt < 20; attempt += 1) await flush();
    release?.(jsonResponse({ data: [], next_cursor: null }));
    await clearing;
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(false);
    harness.service.dispose();
    harness.dispose();
  });

  it('ignores unrelated tool_call_update progress during an in-flight authoritative list', async () => {
    let release: ((response: Response) => void) | undefined;
    let calls = 0;
    const { harness, fakeStream } = createReconcileHarness(() => {
      calls += 1;
      if (calls === 1) {
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }
      return jsonResponse({ data: [], next_cursor: null });
    });
    const tool = harness.byName.get('omnara_interactions')!;
    fakeStream.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(true);
    const listing = tool.execute({ action: 'list', agentId: AGT_A }, execFor());
    for (let attempt = 0; attempt < 20 && release === undefined; attempt += 1) await flush();

    // Unrelated tool-call progress with no tracked pending change keeps the snapshot valid.
    fakeStream.stream().push({
      ...toolCallUpdate('running'),
      tool_call_id: 'tcl_cccccccccccccccccccccccccc',
    } as never);
    fakeStream.stream().push(modelOutputEvent(1, [{ type: 'text', text: 'no own latch' }]));
    await flush();
    release?.(jsonResponse({ data: [], next_cursor: null }));
    await listing;
    expect(harness.service.streamHub.status(AGT_A).pendingInteraction).toBe(false);
    harness.service.dispose();
    harness.dispose();
  });
});
