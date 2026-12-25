import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets } from '../src/redact.js';
import { artifactReferencesOfEvent } from '../src/event-projection.js';
import { registerArtifactTools } from '../src/tools/artifacts.js';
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

const AGT_A = 'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const ART_A = 'art_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const ART_B = 'art_bbbbbbbbbbbbbbbbbbbbbbbbbb';
const ART_C = 'art_cccccccccccccccccccccccccc';
const EVT_1 = 'evt_gggggggggggggggggggggggggg';
const EVT_2 = 'evt_hhhhhhhhhhhhhhhhhhhhhhhhhh';
const EVT_3 = 'evt_iiiiiiiiiiiiiiiiiiiiiiiiii';
const TRN_A = 'trn_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const MCC_A = 'mcc_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const TCL_A = 'tcl_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const repoRoot = join(import.meta.dirname, '..');

const DEFAULT_CONFIG = Config({
  defaultOrgId: ORG_DEFAULT,
  defaultProjectId: PROJ_DEFAULT,
});

function createArtifactHarness(options: HarnessOptions = {}) {
  return createHarness(registerArtifactTools, {
    config: DEFAULT_CONFIG,
    ...options,
  });
}

function artifactFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: ART_A,
    org_id: ORG_A,
    project_id: PROJ_A,
    agent_id: AGT_A,
    content_type: 'text/plain',
    filename: 'notes.txt',
    digest: 'sha256:artifactdigest',
    size_bytes: 123,
    created_at: CREATED,
    ...overrides,
  };
}

function textResponse(body: string, headers: Record<string, string> = { 'content-type': 'text/plain' }) {
  return new Response(body, { status: 200, headers });
}

function eventFixture(sequence: number, id: string, blocks: unknown[], overrides: Record<string, unknown> = {}) {
  const kind = overrides.event_kind ?? 'model_output';
  const base = {
    id,
    org_id: ORG_A,
    project_id: PROJ_A,
    agent_id: AGT_A,
    agent_profile_id: null,
    parent_agent_id: null,
    root_agent_id: AGT_A,
    turn_id: TRN_A,
    turn_sequence: 1,
    sequence,
    created_at: CREATED,
    is_opening_event: false,
    ...overrides,
  };
  if (kind === 'tool_result') {
    return {
      ...base,
      event_kind: 'tool_result',
      tool_call_id: TCL_A,
      outcome: 'succeeded',
      content_blocks: blocks,
    };
  }
  return {
    ...base,
    event_kind: 'model_output',
    model_call_context_id: MCC_A,
    stop_reason: 'end_turn',
    content_blocks: blocks,
  };
}

function validId(prefix: string, index: number): string {
  const letter = ID_ALPHABET[index % ID_ALPHABET.length] ?? 'a';
  return `${prefix}_${letter.repeat(26)}`;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  clearEphemeralSecrets();
});

describe('omnara_artifact metadata', () => {
  it('registers one concurrent-safe tool with finite timeout, timeline-derived description, and presenters', () => {
    const harness = createArtifactHarness();
    expect(harness.register).toHaveBeenCalledTimes(1);
    const tool = harness.byName.get('omnara_artifact')!;
    expect(tool).toBeDefined();
    expect(tool.isConcurrencySafe?.({ action: 'get', agentId: AGT_A, artifactId: ART_A })).toBe(
      true,
    );
    expect(tool.isConcurrencySafe?.({ action: 'read', agentId: AGT_A, artifactId: ART_A })).toBe(
      true,
    );
    expect(tool.isConcurrencySafe?.({ action: 'list_from_timeline', agentId: AGT_A })).toBe(true);
    expect(tool.isConcurrencySafe?.({ action: 'bogus', agentId: AGT_A })).toBe(false);
    expect(tool.timeoutMs).toBeGreaterThan(0);
    expect(Number.isFinite(tool.timeoutMs)).toBe(true);
    expect(typeof tool.presentCall).toBe('function');
    expect(typeof tool.presentResult).toBe('function');
    expect(tool.description).toMatch(/timeline-derived/i);
    expect(tool.description).toMatch(/nothing is written to local files/i);
    for (const word of ['sdk.', 'getArtifact', 'getArtifactContent', 'listEvents', 'listArtifacts']) {
      expect(tool.description).not.toContain(word);
    }
    const props = (tool.parameters as { properties?: Record<string, { description?: string }> })
      .properties ?? {};
    expect(props.action?.description).toMatch(/get/i);
    expect(props.action?.description).toMatch(/read/i);
    expect(props.action?.description).toMatch(/list_from_timeline/i);
    expect(props.action?.description).toMatch(/never a global listing|no global artifact list/i);
    expect(props.artifactId?.description).toMatch(/art_/);
  });

  it('keeps the timeline-scan limit qualifier and events meaning', () => {
    const defaultHarness = createArtifactHarness();
    const defaultProps = (defaultHarness.byName.get('omnara_artifact')!.parameters as {
      properties?: Record<string, { description?: string }>;
    }).properties!;
    expect(defaultProps.limit?.description).toBe(
      '1-50 events, default 50; list_from_timeline only.',
    );
    const customHarness = createArtifactHarness({
      config: Config({
        defaultOrgId: ORG_DEFAULT,
        defaultProjectId: PROJ_DEFAULT,
        maxEventsPerRead: 25,
      }),
    });
    const customProps = (customHarness.byName.get('omnara_artifact')!.parameters as {
      properties?: Record<string, { description?: string }>;
    }).properties!;
    expect(customProps.limit?.description).toBe(
      '1-25 events, default 25; list_from_timeline only.',
    );
    expect(defaultProps.orgId?.description).toBe(
      'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
    );
  });
});

describe('omnara_artifact get', () => {
  it('returns artifact metadata and digest without fabricating absent fields', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/artifacts/${ART_A}`);
      expect(query.toString()).toBe('');
      return jsonResponse(artifactFixture());
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'get', orgId: ORG_A, projectId: PROJ_A, agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      action: 'get',
      artifactId: ART_A,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      contentType: 'text/plain',
      filename: 'notes.txt',
      digest: 'sha256:artifactdigest',
      sizeBytes: 123,
      createdAt: CREATED,
    });
  });

  it('omits optional metadata fields when the API omits them', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({
        id: ART_A,
        org_id: ORG_A,
        project_id: PROJ_A,
        agent_id: AGT_A,
        created_at: CREATED,
      }),
    );
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'get', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toEqual({
      action: 'get',
      artifactId: ART_A,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      createdAt: CREATED,
    });
    expect('digest' in result).toBe(false);
    expect('contentType' in result).toBe(false);
    expect('filename' in result).toBe(false);
    expect('sizeBytes' in result).toBe(false);
  });

  it('redacts echoed secrets and bounds rendered text', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        artifactFixture({
          filename: `secret-${PAT}.txt`,
          digest: `sha256:${PAT}`,
          content_type: `text/plain; Bearer ${PAT}`,
        }),
      ),
    );
    const stored = { value: PAT, source: 'env' };
    const harness = createArtifactHarness({ stored, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'get', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    const json = JSON.stringify(result);
    expect(json).toContain('[REDACTED]');
    expect(json).not.toContain(PAT);

    const tight = createArtifactHarness({
      config: Config({
        defaultOrgId: ORG_DEFAULT,
        defaultProjectId: PROJ_DEFAULT,
        maxRenderTextChars: 70,
      }),
      stored,
      deps: { fetch: fetchImpl },
    }).byName.get('omnara_artifact')!;
    const rendered = renderText(tight, { action: 'get' }, result, 70);
    expect(rendered.length).toBeLessThanOrEqual(70);
    expect(rendered).not.toContain(PAT);
  });

  it('normalizes redacted API failures and forwards exec.signal', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: `missing artifact Bearer ${PAT}`, code: 'not_found' }, 404),
    );
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    let caught: unknown;
    try {
      await tool.execute({ action: 'get', agentId: AGT_A, artifactId: ART_A }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 404, code: 'not_found' });
    expect((caught as Error).message).toContain('[REDACTED]');
    expect((caught as Error).message).not.toContain(PAT);
  });
});

describe('omnara_artifact read', () => {
  it('returns a bounded UTF-8 text preview with digest and metadata', async () => {
    const body = `${'é'.repeat(20)} tail`;
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return textResponse(body, {
          'content-type': 'text/plain; charset=utf-8',
          'X-Omnara-File-Digest': 'sha256:header-digest',
        });
      }
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/artifacts/${ART_A}`);
      return jsonResponse(artifactFixture({ size_bytes: Buffer.byteLength(body, 'utf8') }));
    });
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventTextBytes: 21,
      maxRenderTextChars: 120,
    });
    const harness = createArtifactHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/artifacts/${ART_A}`,
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/artifacts/${ART_A}/content`,
    ]);
    expect(result).toMatchObject({
      action: 'read',
      artifactId: ART_A,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      binary: false,
      contentType: 'text/plain',
      filename: 'notes.txt',
      digest: 'sha256:artifactdigest',
      sizeBytes: 45,
      createdAt: CREATED,
      truncated: true,
    });
    const text = (result as { text?: string }).text;
    expect(typeof text).toBe('string');
    expect(Buffer.byteLength(text!, 'utf8')).toBeLessThanOrEqual(21);
    expect(text).not.toContain('\uFFFD');
    expect('path' in result).toBe(false);

    const rendered = renderText(tool, { action: 'read' }, result, 120);
    expect(rendered.length).toBeLessThanOrEqual(120);
    expect(rendered).toContain('sha256:artifactdigest');
    expect(rendered).toMatch(/truncated/i);
  });

  it('uses the FILE_DIGEST_HEADER digest when artifact metadata omits digest', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return textResponse('hello', {
          'content-type': 'text/plain',
          'X-Omnara-File-Digest': 'sha256:from-header',
        });
      }
      return jsonResponse({
        id: ART_A,
        org_id: ORG_A,
        project_id: PROJ_A,
        agent_id: AGT_A,
        content_type: 'text/plain',
        created_at: CREATED,
      });
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      digest: 'sha256:from-header',
      text: 'hello',
      truncated: false,
    });
  });

  it('previews text from an uppercase response header when metadata omits content type', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return textResponse('Hello header text', {
          'content-type': 'TEXT/PLAIN; CHARSET=UTF-8',
        });
      }
      return jsonResponse(
        artifactFixture({
          content_type: undefined,
          filename: undefined,
          digest: undefined,
          size_bytes: undefined,
        }),
      );
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      contentType: 'TEXT/PLAIN; CHARSET=UTF-8',
      text: 'Hello header text',
      truncated: false,
    });
    expect('digest' in result).toBe(false);
  });

  it('previews text with metadata content type and an uppercase response header', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return textResponse('Upper header text', {
          'content-type': 'TEXT/PLAIN; CHARSET=UTF-8',
        });
      }
      return jsonResponse(artifactFixture({ content_type: 'text/plain' }));
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      contentType: 'text/plain',
      text: 'Upper header text',
      truncated: false,
    });
  });

  it('treats metadata-present binary content with an uppercase IMAGE/PNG header as binary', async () => {
    const blobText = vi.spyOn(Blob.prototype, 'text');
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
          status: 200,
          headers: { 'content-type': 'IMAGE/PNG' },
        });
      }
      return jsonResponse(
        artifactFixture({
          content_type: 'application/octet-stream',
          filename: 'pixel.png',
          digest: 'sha256:upperbin',
          size_bytes: 4,
        }),
      );
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: true,
      contentType: 'application/octet-stream',
      filename: 'pixel.png',
      digest: 'sha256:upperbin',
      truncated: false,
    });
    expect('text' in result).toBe(false);
    expect(blobText).not.toHaveBeenCalled();
  });

  it('previews header-only application/json and +json content as bounded redacted text', async () => {
    for (const contentType of ['application/json', 'application/vnd.api+json']) {
      const { fetchImpl } = createRecordingFetch((request) => {
        const { pathname } = pathAndQuery(request);
        if (pathname.endsWith('/content')) {
          return new Response(`{"token":"${PAT}"}`, {
            status: 200,
            headers: { 'content-type': contentType },
          });
        }
        return jsonResponse(
          artifactFixture({
            content_type: undefined,
            filename: undefined,
            digest: undefined,
            size_bytes: undefined,
          }),
        );
      });
      const harness = createArtifactHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_artifact')!;

      const result = (await tool.execute(
        { action: 'read', agentId: AGT_A, artifactId: ART_A },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, contentType).toMatchObject({
        action: 'read',
        binary: false,
        contentType,
        truncated: false,
      });
      const text = (result as { text?: string }).text;
      expect(typeof text, contentType).toBe('string');
      expect(text, contentType).toContain('[REDACTED]');
      expect(text, contentType).not.toContain(PAT);
      expect('path' in result, contentType).toBe(false);
    }
  });

  it('treats header-only image/png content as binary without a text decode', async () => {
    const blobText = vi.spyOn(Blob.prototype, 'text');
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return jsonResponse(
        artifactFixture({
          content_type: undefined,
          filename: undefined,
          digest: undefined,
          size_bytes: undefined,
        }),
      );
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: true,
      contentType: 'image/png',
      truncated: false,
    });
    expect('text' in result).toBe(false);
    expect(blobText).not.toHaveBeenCalled();
  });

  it('previews application/json artifact content with metadata content type and redacts secrets in the JSON body', async () => {
    for (const contentType of ['application/json', 'application/vnd.api+json']) {
      const { fetchImpl } = createRecordingFetch((request) => {
        const { pathname } = pathAndQuery(request);
        if (pathname.endsWith('/content')) {
          return jsonResponse({ token: PAT, nested: { message: 'hello' } }, 200);
        }
        return jsonResponse(artifactFixture({ content_type: contentType }));
      });
      const harness = createArtifactHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_artifact')!;

      const result = (await tool.execute(
        { action: 'read', agentId: AGT_A, artifactId: ART_A },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, contentType).toMatchObject({
        action: 'read',
        binary: false,
        contentType,
        filename: 'notes.txt',
        digest: 'sha256:artifactdigest',
        truncated: false,
      });
      const text = (result as { text?: string }).text;
      expect(typeof text, contentType).toBe('string');
      expect(text, contentType).toContain('[REDACTED]');
      expect(text, contentType).toContain('hello');
      expect(text, contentType).not.toContain(PAT);
      expect(JSON.stringify(result), contentType).not.toContain(PAT);
      expect('path' in result, contentType).toBe(false);
    }
  });

  it('previews primitive JSON blobs as redacted UTF-8 text', async () => {
    for (const [raw, expected] of [
      ['true', 'true'],
      ['123', '123'],
      ['"hello"', '"hello"'],
    ] as const) {
      const { fetchImpl } = createRecordingFetch((request) => {
        const { pathname } = pathAndQuery(request);
        if (pathname.endsWith('/content')) {
          return new Response(raw, {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return jsonResponse(artifactFixture({ content_type: 'application/json' }));
      });
      const harness = createArtifactHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_artifact')!;

      const result = (await tool.execute(
        { action: 'read', agentId: AGT_A, artifactId: ART_A },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, raw).toMatchObject({
        action: 'read',
        binary: false,
        contentType: 'application/json',
        text: expected,
        truncated: false,
      });
    }
  });

  it('truncates JSON previews at maxEventTextBytes after redaction and sets truncated true', async () => {
    const body = JSON.stringify({ secret: PAT, data: 'x'.repeat(64) });
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return jsonResponse(
        artifactFixture({
          content_type: 'application/json',
          digest: 'sha256:jsoncap',
          size_bytes: Buffer.byteLength(body, 'utf8'),
        }),
      );
    });
    const harness = createArtifactHarness({
      config: Config({
        defaultOrgId: ORG_DEFAULT,
        defaultProjectId: PROJ_DEFAULT,
        maxEventTextBytes: 16,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      contentType: 'application/json',
      digest: 'sha256:jsoncap',
      truncated: true,
    });
    const text = (result as { text?: string }).text ?? '';
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(16);
    expect(text).not.toContain('�');
    expect(text).not.toContain(PAT);
    expect(JSON.stringify(result)).not.toContain(PAT);
  });

  it('redacts JSON secrets before truncation so a boundary-cut token cannot leak a prefix', async () => {
    const body = JSON.stringify({ token: PAT });
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return jsonResponse(
        artifactFixture({
          content_type: 'application/json',
          digest: 'sha256:jsonboundary',
          size_bytes: Buffer.byteLength(body, 'utf8'),
        }),
      );
    });
    const harness = createArtifactHarness({
      config: Config({
        defaultOrgId: ORG_DEFAULT,
        defaultProjectId: PROJ_DEFAULT,
        maxEventTextBytes: 16,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      contentType: 'application/json',
      digest: 'sha256:jsonboundary',
      truncated: true,
    });
    const text = (result as { text?: string }).text ?? '';
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(16);
    expect(text).not.toContain(PAT);
    expect(text).not.toMatch(/omnara/i);
    expect(text).toContain('[RED');
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(JSON.stringify(result)).not.toMatch(/omnara/i);
  });

  it('caps JSON previews by maxResponseBytes with truncated true and digest', async () => {
    const body = JSON.stringify({ data: 'a'.repeat(5_000) });
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return jsonResponse(
        artifactFixture({
          content_type: 'application/json',
          digest: 'sha256:jsonresponsecap',
          size_bytes: body.length,
        }),
      );
    });
    const harness = createArtifactHarness({
      config: Config({
        defaultOrgId: ORG_DEFAULT,
        defaultProjectId: PROJ_DEFAULT,
        maxEventTextBytes: 10_000,
        maxResponseBytes: 600,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(600);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      contentType: 'application/json',
      digest: 'sha256:jsonresponsecap',
      truncated: true,
    });
    expect((result as { text: string }).text.length).toBeLessThan(body.length);
  });

  it('previews JSON artifacts purely in memory with zero fs access', async () => {
    for (const file of ['src/tools/artifacts.ts', 'src/tools/binary-preview.ts']) {
      const source = readFileSync(join(repoRoot, file), 'utf8');
      expect(source, file).not.toMatch(/\bfrom\s+['"](?:node:)?fs(?:\/promises)?['"]/);
      expect(source, file).not.toMatch(/\b(?:writeFile|readFile|mkdir|createWriteStream)\s*\(/);
    }
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return new Response('{"ok":true}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return jsonResponse(artifactFixture({ content_type: 'application/json' }));
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      contentType: 'application/json',
      text: '{"ok":true}',
      truncated: false,
    });
    expect('path' in result).toBe(false);
  });

  it('returns an empty text preview with truncated false for empty text/plain content', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) return textResponse('');
      return jsonResponse(artifactFixture({ content_type: 'text/plain' }));
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      contentType: 'text/plain',
      text: '',
      truncated: false,
    });
  });

  it('returns metadata and digest only for binary content without reading text', async () => {
    const blobText = vi.spyOn(Blob.prototype, 'text');
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return jsonResponse(
        artifactFixture({
          content_type: 'image/png',
          filename: 'pixel.png',
          digest: 'sha256:bin',
          size_bytes: 4,
        }),
      );
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toEqual({
      action: 'read',
      artifactId: ART_A,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      binary: true,
      contentType: 'image/png',
      filename: 'pixel.png',
      digest: 'sha256:bin',
      sizeBytes: 4,
      createdAt: CREATED,
      truncated: false,
    });
    expect('text' in result).toBe(false);
    expect(blobText).not.toHaveBeenCalled();

    const rendered = renderText(tool, { action: 'read' }, result, 4_096);
    expect(rendered).toMatch(/binary/i);
    expect(rendered).toContain('sha256:bin');
    expect(rendered).toContain('pixel.png');
  });

  it('returns metadata and digest only for unknown or streamed content types', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return new Response(new Uint8Array([0x61, 0x62, 0x63]), { status: 200 });
      }
      return jsonResponse(
        artifactFixture({ content_type: 'application/octet-stream', filename: 'blob.bin' }),
      );
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({ action: 'read', binary: true, digest: 'sha256:artifactdigest' });
    expect('text' in result).toBe(false);
  });

  it('omits sizeBytes when artifact metadata omits it even though the content blob has bytes', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) return textResponse('hello');
      return jsonResponse(artifactFixture({ size_bytes: undefined }));
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      contentType: 'text/plain',
      text: 'hello',
      truncated: false,
    });
    expect('sizeBytes' in result).toBe(false);
  });

  it('previews text when artifact metadata is binary but the response header is text/plain', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return textResponse('Header says text', { 'content-type': 'text/plain' });
      }
      return jsonResponse(
        artifactFixture({
          content_type: 'application/octet-stream',
          filename: 'blob.bin',
          digest: 'sha256:headertext',
          size_bytes: 16,
        }),
      );
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      contentType: 'application/octet-stream',
      filename: 'blob.bin',
      digest: 'sha256:headertext',
      text: 'Header says text',
      truncated: false,
    });
  });

  it('caps the canonical read result by maxResponseBytes', async () => {
    const body = 'a'.repeat(5_000);
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) return textResponse(body);
      return jsonResponse(artifactFixture({ size_bytes: body.length }));
    });
    const config = Config({
      defaultOrgId: ORG_DEFAULT,
      defaultProjectId: PROJ_DEFAULT,
      maxEventTextBytes: 10_000,
      maxResponseBytes: 600,
    });
    const harness = createArtifactHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    const json = JSON.stringify(result);
    expect(Buffer.byteLength(json, 'utf8')).toBeLessThanOrEqual(600);
    expect(result).toMatchObject({ action: 'read', binary: false, truncated: true });
    expect((result as { text: string }).text.length).toBeLessThan(body.length);
  });

  it('redacts secrets in text previews before bounding', async () => {
    const body = `token is ${PAT} and header Bearer ${PAT}`;
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) return textResponse(body);
      return jsonResponse(artifactFixture({ size_bytes: body.length }));
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect((result as { text: string }).text).toContain('[REDACTED]');
    expect(JSON.stringify(result)).not.toContain(PAT);
  });

  it('normalizes missing content responses into redacted errors', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return jsonResponse({ error: `content missing ${PAT}`, code: 'not_found' }, 404);
      }
      return jsonResponse(artifactFixture());
    });
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    let caught: unknown;
    try {
      await tool.execute({ action: 'read', agentId: AGT_A, artifactId: ART_A }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 404, code: 'not_found' });
    expect((caught as Error).message).not.toContain(PAT);
  });
});

describe('omnara_artifact list_from_timeline', () => {
  it('scans one bounded events page, extracts media_ref references deterministically, and labels them timeline-derived', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/events`);
      expect(query.get('after_sequence')).toBe('5');
      expect(query.get('limit')).toBe('3');
      expect(query.get('before_sequence')).toBeNull();
      return jsonResponse({
        data: [
          eventFixture(8, EVT_3, [{ type: 'media_ref', artifact_id: ART_B }], {
            created_at: UPDATED,
          }),
          eventFixture(6, EVT_1, [
            { type: 'text', text: 'hello' },
            { type: 'media_ref', artifact_id: ART_A, exclude_from_model_context: true },
            { type: 'media_ref', artifact_id: ART_A },
          ]),
          eventFixture(7, EVT_2, [{ type: 'media_ref', artifact_id: ART_C }], {
            event_kind: 'tool_result',
          }),
        ],
        next_after_sequence: 8,
        next_before_sequence: null,
        has_more: true,
      });
    });
    const config = Config({
      defaultOrgId: ORG_DEFAULT,
      defaultProjectId: PROJ_DEFAULT,
      maxEventsPerRead: 3,
    });
    const harness = createArtifactHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      {
        action: 'list_from_timeline',
        orgId: ORG_A,
        projectId: PROJ_A,
        agentId: AGT_A,
        afterSequence: 5,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      action: 'list_from_timeline',
      timelineDerived: true,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      artifacts: [
        {
          artifactId: ART_A,
          sequence: 6,
          eventId: EVT_1,
          eventKind: 'model_output',
          blockIndex: 1,
          createdAt: CREATED,
          excludeFromModelContext: true,
        },
        {
          artifactId: ART_A,
          sequence: 6,
          eventId: EVT_1,
          eventKind: 'model_output',
          blockIndex: 2,
          createdAt: CREATED,
        },
        {
          artifactId: ART_C,
          sequence: 7,
          eventId: EVT_2,
          eventKind: 'tool_result',
          blockIndex: 0,
          createdAt: CREATED,
        },
        {
          artifactId: ART_B,
          sequence: 8,
          eventId: EVT_3,
          eventKind: 'model_output',
          blockIndex: 0,
          createdAt: UPDATED,
        },
      ],
      scannedEvents: 3,
      nextAfterSequence: 8,
      nextBeforeSequence: null,
      hasMore: true,
      truncated: false,
    });

    const rendered = renderText(tool, { action: 'list_from_timeline' }, result, 4_096);
    expect(rendered).toMatch(/timeline-derived/i);
    expect(rendered).not.toMatch(/all artifacts|global/i);
    expect(rendered).toContain(ART_A);
  });

  it('defensively bounds the scan to maxEventsPerRead and never paginates on its own', async () => {
    const events = Array.from({ length: 5 }, (_, index) =>
      eventFixture(index + 1, validId('evt', index), [
        { type: 'media_ref', artifact_id: validId('art', index) },
      ]),
    );
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse({
        data: events,
        next_after_sequence: 5,
        next_before_sequence: 5,
        has_more: true,
      }),
    );
    const harness = createArtifactHarness({
      config: Config({
        defaultOrgId: ORG_DEFAULT,
        defaultProjectId: PROJ_DEFAULT,
        maxEventsPerRead: 2,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'list_from_timeline', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toMatchObject({
      action: 'list_from_timeline',
      timelineDerived: true,
      scannedEvents: 2,
      truncated: true,
      hasMore: true,
    });
    expect((result as { artifacts: unknown[] }).artifacts).toHaveLength(2);
  });

  it('forwards a positive beforeSequence cursor and maps returned cursors', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/events`);
      expect(query.get('before_sequence')).toBe('10');
      expect(query.get('after_sequence')).toBeNull();
      expect(query.get('limit')).toBe('2');
      return jsonResponse({
        data: [
          eventFixture(8, EVT_1, [{ type: 'media_ref', artifact_id: ART_A }]),
          eventFixture(9, EVT_2, [{ type: 'media_ref', artifact_id: ART_B }]),
        ],
        next_after_sequence: 9,
        next_before_sequence: 8,
        has_more: true,
      });
    });
    const harness = createArtifactHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxEventsPerRead: 2,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'list_from_timeline', agentId: AGT_A, beforeSequence: 10, limit: 2 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toMatchObject({
      action: 'list_from_timeline',
      timelineDerived: true,
      scannedEvents: 2,
      nextAfterSequence: 9,
      nextBeforeSequence: 8,
      hasMore: true,
      truncated: false,
    });
    const artifacts = result.artifacts as Array<{ sequence: number }>;
    expect(artifacts.map((item) => item.sequence)).toEqual([8, 9]);
  });

  it('preserves non-skipping cursors when trimming a backward scan', async () => {
    const events = [
      eventFixture(3, EVT_1, [{ type: 'media_ref', artifact_id: ART_A }]),
      eventFixture(4, EVT_2, [{ type: 'media_ref', artifact_id: ART_B }]),
      eventFixture(5, EVT_3, [{ type: 'media_ref', artifact_id: ART_C }]),
    ];
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { query } = pathAndQuery(request);
      expect(query.get('before_sequence')).toBe('10');
      return jsonResponse({
        data: events,
        next_after_sequence: 5,
        next_before_sequence: 42,
        has_more: true,
      });
    });
    const harness = createArtifactHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxResponseBytes: 700,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'list_from_timeline', agentId: AGT_A, beforeSequence: 10 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(700);
    const artifacts = result.artifacts as Array<{ sequence: number }>;
    expect(artifacts.length).toBeGreaterThan(0);
    expect(artifacts.length).toBeLessThan(3);
    expect(result.nextAfterSequence).toBe(artifacts.at(-1)!.sequence);
    expect(result.nextBeforeSequence).toBe(artifacts[0]!.sequence);
    expect(result).toMatchObject({ hasMore: true, truncated: true });
  });

  it('uses false hasMore and request cursors when no artifact reference fits the budget', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { query } = pathAndQuery(request);
      if (query.get('before_sequence') === '10') {
        return jsonResponse({
          data: [eventFixture(3, EVT_1, [{ type: 'media_ref', artifact_id: ART_A }])],
          next_after_sequence: 5,
          next_before_sequence: 1,
          has_more: true,
        });
      }
      return jsonResponse({
        data: [eventFixture(3, EVT_1, [{ type: 'media_ref', artifact_id: ART_A }])],
        next_after_sequence: 5,
        next_before_sequence: null,
        has_more: true,
      });
    });
    const harness = createArtifactHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxResponseBytes: 400,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const forward = (await tool.execute(
      { action: 'list_from_timeline', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, forward);
    expect(forward).toMatchObject({
      artifacts: [],
      truncated: true,
      hasMore: false,
      nextAfterSequence: 0,
      nextBeforeSequence: null,
    });

    const backward = (await tool.execute(
      { action: 'list_from_timeline', agentId: AGT_A, beforeSequence: 10 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, backward);
    expect(backward).toMatchObject({
      artifacts: [],
      truncated: true,
      hasMore: false,
      nextAfterSequence: 5,
      nextBeforeSequence: 10,
    });
  });

  it('caps list_from_timeline output by maxResponseBytes and sets clean truncation flags', async () => {
    const events = Array.from({ length: 10 }, (_, index) =>
      eventFixture(index + 1, validId('evt', index), [
        { type: 'media_ref', artifact_id: validId('art', index) },
      ]),
    );
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({
        data: events,
        next_after_sequence: 10,
        next_before_sequence: null,
        has_more: false,
      }),
    );
    const harness = createArtifactHarness({
      config: Config({
        defaultOrgId: ORG_DEFAULT,
        defaultProjectId: PROJ_DEFAULT,
        maxResponseBytes: 550,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const result = (await tool.execute(
      { action: 'list_from_timeline', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(550);
    expect(result).toMatchObject({ truncated: true, hasMore: true });
    const artifacts = (result as { artifacts: Array<{ sequence: number }> }).artifacts;
    expect(artifacts.length).toBeLessThan(events.length);
    const sequences = artifacts.map((item) => item.sequence);
    expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
    expect(result.nextAfterSequence).toBe(sequences.at(-1));
  });

  it('redacts secrets in artifact references and rendered output', () => {
    const refs = artifactReferencesOfEvent({
      id: `evt_${PAT}`,
      sequence: 1,
      event_kind: 'model_output',
      created_at: `created-${PAT}`,
      content_blocks: [
        { type: 'media_ref', artifact_id: `art_${PAT}`, exclude_from_model_context: false },
      ],
    });
    const json = JSON.stringify(refs);
    expect(json).toContain('[REDACTED]');
    expect(json).not.toContain(PAT);

    const harness = createArtifactHarness();
    const tool = harness.byName.get('omnara_artifact')!;
    const rendered = renderText(
      tool,
      { action: 'list_from_timeline', agentId: AGT_A },
      {
        action: 'list_from_timeline',
        timelineDerived: true,
        orgId: ORG_A,
        projectId: PROJ_A,
        agentId: AGT_A,
        artifacts: [
          {
            artifactId: `art_${PAT}`,
            sequence: 1,
            eventId: EVT_1,
            eventKind: 'model_output',
            blockIndex: 0,
            createdAt: CREATED,
          },
        ],
        scannedEvents: 1,
        nextAfterSequence: 1,
        nextBeforeSequence: null,
        hasMore: false,
        truncated: false,
      },
      4_096,
    );
    expect(rendered).toContain('[REDACTED]');
    expect(rendered).not.toContain(PAT);
  });

  it('rejects list_from_timeline-only parameters on get and read before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(artifactFixture()));
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    for (const action of ['get', 'read'] as const) {
      for (const extra of [
        { afterSequence: 1 },
        { beforeSequence: 2 },
        { limit: 5 },
      ]) {
        await expect(
          tool.execute(
            { action, agentId: AGT_A, artifactId: ART_A, ...extra } as never,
            execFor(),
          ),
        ).rejects.toMatchObject({
          name: 'OmnaraInvalidArgumentError',
          code: 'omnara_invalid_argument',
        });
      }
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('rejects invalid actions and list_from_timeline arguments before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_after_sequence: 0, next_before_sequence: null, has_more: false }),
    );
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;

    const invalid: unknown[] = [
      { action: 'get', agentId: AGT_A },
      { action: 'get', agentId: '  ', artifactId: ART_A },
      { action: 'get', agentId: AGT_A, artifactId: '' },
      { action: 'list_from_timeline', agentId: ' ' },
      { action: 'list_from_timeline', agentId: AGT_A, afterSequence: -1 },
      {
        action: 'list_from_timeline',
        agentId: AGT_A,
        afterSequence: 1,
        beforeSequence: 2,
      },
      { action: 'list_from_timeline', agentId: AGT_A, limit: 0 },
      { action: 'list_from_timeline', agentId: AGT_A, limit: 201 },
    ];
    for (const args of invalid) {
      await expect(tool.execute(args as never, execFor())).rejects.toMatchObject({
        code: 'omnara_invalid_argument',
      });
    }
    for (const args of [
      {},
      { action: 'bogus' },
      { action: 3 },
      { action: 'get' },
      { action: 'read', artifactId: ART_A },
      { action: 'list_from_timeline' },
      { action: 'list_from_timeline', agentId: AGT_A, afterSequence: 1.5 },
      { action: 'list_from_timeline', agentId: AGT_A, beforeSequence: '2' },
      { action: 'list_from_timeline', agentId: AGT_A, limit: 1.5 },
    ]) {
      await expect(tool.execute(args as never, execFor())).rejects.toThrow();
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('uses strict schemas rejecting extra secret fields at every level', async () => {
    const harness = createArtifactHarness();
    const tool = harness.byName.get('omnara_artifact')!;
    const validRef = {
      artifactId: ART_A,
      sequence: 1,
      eventId: EVT_1,
      eventKind: 'model_output',
      blockIndex: 0,
      createdAt: CREATED,
    };
    const validList = {
      action: 'list_from_timeline',
      timelineDerived: true,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      artifacts: [validRef],
      scannedEvents: 1,
      nextAfterSequence: 1,
      nextBeforeSequence: null,
      hasMore: false,
      truncated: false,
    };
    expect(validateJsonSchemaValue(tool.output.schema, validList)).toEqual([]);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...validList, secret: PAT }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...validList,
        artifacts: [{ ...validRef, secret: PAT }],
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...validList, timelineDerived: false }).length,
    ).toBeGreaterThan(0);

    const validGet = {
      action: 'get',
      artifactId: ART_A,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      createdAt: CREATED,
    };
    expect(validateJsonSchemaValue(tool.output.schema, validGet)).toEqual([]);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...validGet, secret: PAT }).length,
    ).toBeGreaterThan(0);

    const validRead = {
      action: 'read',
      artifactId: ART_A,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      binary: false,
      contentType: 'text/plain',
      digest: 'sha256:abc',
      text: 'hello',
      truncated: false,
      createdAt: CREATED,
    };
    expect(validateJsonSchemaValue(tool.output.schema, validRead)).toEqual([]);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...validRead, secret: PAT }).length,
    ).toBeGreaterThan(0);
  });
});

describe('omnara_artifact abort and credentials', () => {
  it('rejects pre-aborted executions before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(artifactFixture()));
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;
    const controller = new AbortController();
    controller.abort();
    for (const args of [
      { action: 'get', agentId: AGT_A, artifactId: ART_A },
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      { action: 'list_from_timeline', agentId: AGT_A },
    ]) {
      await expectAborted(tool.execute(args as never, execFor(controller.signal)), 'artifact pre-abort');
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('forwards exec.signal to get, read, and list_from_timeline requests', async () => {
    for (const args of [
      { action: 'get', agentId: AGT_A, artifactId: ART_A },
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      { action: 'list_from_timeline', agentId: AGT_A },
    ]) {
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
      const harness = createArtifactHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_artifact')!;
      await expectAborted(tool.execute(args as never, execFor(controller.signal)), 'artifact in-flight abort');
      expect(requests[0]?.signal.aborted, String(args.action)).toBe(true);
    }
  });

  it('resolves credentials fresh per operation', async () => {
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(artifactFixture()));
    const harness = createArtifactHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;
    await tool.execute({ action: 'get', agentId: AGT_A, artifactId: ART_A }, execFor());
    await tool.execute({ action: 'get', agentId: AGT_A, artifactId: ART_A }, execFor());
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(2);
  });
});

describe('v0.4.0 artifact octet-stream UTF-8 text extension fallback', () => {
  it('previews octet-stream readable text files with previewFallback and strict schema', async () => {
    const body = `# notes\nBearer ${PAT} ${'y'.repeat(80)}`;
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        });
      }
      return jsonResponse(
        artifactFixture({
          content_type: 'application/octet-stream',
          filename: 'notes.md',
          digest: 'sha256:md',
          size_bytes: body.length,
        }),
      );
    });
    const config = Config({
      defaultOrgId: ORG_DEFAULT,
      defaultProjectId: PROJ_DEFAULT,
      maxEventTextBytes: 64,
      maxRenderTextChars: 2048,
    });
    const harness = createArtifactHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;
    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      contentType: 'application/octet-stream',
      filename: 'notes.md',
      previewFallback: 'extension_utf8',
      digest: 'sha256:md',
      truncated: true,
    });
    expect(result.text).not.toContain(PAT);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...result, secret: PAT }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...result,
        previewFallback: 'not_valid',
      }).length,
    ).toBeGreaterThan(0);
    const rendered = renderText(tool, {}, result, 2048);
    expect(rendered).toMatch(/Text preview \(extension fallback/i);
    expect(rendered).not.toMatch(/Binary content/i);
    expect(rendered).not.toContain(PAT);
  });

  it('keeps NUL/invalid/unknown/other-type artifacts metadata-only', async () => {
    const cases: Array<[string, string, string, Uint8Array | string]> = [
      ['plan.md', 'application/octet-stream', 'plan.md', new Uint8Array([0x61, 0x00])],
      ['bad.md', 'application/octet-stream', 'bad.md', new Uint8Array([0xff, 0xfe])],
      ['blob.bin', 'application/octet-stream', 'blob.bin', 'hello'],
      ['plan.md', 'image/png', 'plan.md', 'hello'],
    ];
    for (const [label, contentType, filename, body] of cases) {
      const { fetchImpl } = createRecordingFetch((request) => {
        const { pathname } = pathAndQuery(request);
        if (pathname.endsWith('/content')) {
          return new Response(body, {
            status: 200,
            headers: { 'content-type': contentType },
          });
        }
        return jsonResponse(artifactFixture({ content_type: contentType, filename }));
      });
      const harness = createArtifactHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_artifact')!;
      const result = (await tool.execute(
        { action: 'read', agentId: AGT_A, artifactId: ART_A },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, label).toMatchObject({ action: 'read', binary: true, truncated: false });
      expect('text' in result, label).toBe(false);
      expect('previewFallback' in result, label).toBe(false);
    }
  });
});

describe('v0.4.0 review round 1: artifact fallback redaction/truncation and extension coverage', () => {
  it('redacts secrets before truncating the artifact extension fallback preview', async () => {
    const body = `${'x'.repeat(55)}${PAT}${'y'.repeat(40)}`;
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/content')) {
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        });
      }
      return jsonResponse(
        artifactFixture({
          content_type: 'application/octet-stream',
          filename: 'plan.md',
          digest: 'sha256:plan',
          size_bytes: body.length,
        }),
      );
    });
    const config = Config({
      defaultOrgId: ORG_DEFAULT,
      defaultProjectId: PROJ_DEFAULT,
      maxEventTextBytes: 64,
      maxRenderTextChars: 2048,
    });
    const harness = createArtifactHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;
    const result = (await tool.execute(
      { action: 'read', agentId: AGT_A, artifactId: ART_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      binary: false,
      previewFallback: 'extension_utf8',
      truncated: true,
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(PAT);
    expect(serialized).not.toContain('omnara_pat_v1_');
    expect(serialized).not.toContain('omnara_');
    expect(result.text as string).toContain('[REDACTED');
    expect(Buffer.byteLength(result.text as string, 'utf8')).toBeLessThanOrEqual(64);
    const rendered = renderText(tool, {}, result, 2048);
    expect(rendered).not.toContain(PAT);
    expect(rendered).not.toContain('omnara_pat_v1_');
  });

  it('covers every required text extension (lower/upper) and near-misses', async () => {
    const extensions = [
      '.md', '.txt', '.json', '.yaml', '.yml', '.ts', '.js', '.mjs', '.py',
      '.csv', '.tsv', '.xml', '.toml', '.html', '.css', '.sh', '.sql',
    ];
    for (const extension of extensions) {
      for (const filename of [`file${extension}`, `FILE${extension.toUpperCase()}`]) {
        const { fetchImpl } = createRecordingFetch((request) => {
          const { pathname } = pathAndQuery(request);
          if (pathname.endsWith('/content')) {
            return new Response('hello', {
              status: 200,
              headers: { 'content-type': 'application/octet-stream' },
            });
          }
          return jsonResponse(
            artifactFixture({
              content_type: 'application/octet-stream',
              filename,
              digest: 'sha256:ext',
            }),
          );
        });
        const harness = createArtifactHarness({
          stored: { value: PAT, source: 'env' },
          deps: { fetch: fetchImpl },
        });
        const tool = harness.byName.get('omnara_artifact')!;
        const result = (await tool.execute(
          { action: 'read', agentId: AGT_A, artifactId: ART_A },
          execFor(),
        )) as Record<string, unknown>;
        validateOutput(tool, result);
        expect(result, filename).toMatchObject({
          binary: false,
          previewFallback: 'extension_utf8',
          text: 'hello',
        });
      }
    }
    for (const filename of ['file.mdx', 'file.md.bak', 'file.tar.gz', 'file']) {
      const { fetchImpl } = createRecordingFetch((request) => {
        const { pathname } = pathAndQuery(request);
        if (pathname.endsWith('/content')) {
          return new Response('hello', {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
          });
        }
        return jsonResponse(
          artifactFixture({
            content_type: 'application/octet-stream',
            filename,
            digest: 'sha256:near',
          }),
        );
      });
      const harness = createArtifactHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_artifact')!;
      const result = (await tool.execute(
        { action: 'read', agentId: AGT_A, artifactId: ART_A },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, filename).toMatchObject({ binary: true, truncated: false });
      expect('text' in result, filename).toBe(false);
      expect('previewFallback' in result, filename).toBe(false);
    }
  });
});


describe('v0.5.0 artifact timeline scan limit cap', () => {
  it('accepts limit 500 and rejects 501 when maxEventsPerRead is raised to the Omnara hard cap', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventsPerRead: 500,
    });
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_after_sequence: 0, next_before_sequence: null, has_more: false }),
    );
    const harness = createArtifactHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;
    await tool.execute({ action: 'list_from_timeline', agentId: AGT_A, limit: 500 } as never, execFor());
    expect(spy).toHaveBeenCalledTimes(1);
    await expect(
      tool.execute({ action: 'list_from_timeline', agentId: AGT_A, limit: 501 } as never, execFor()),
    ).rejects.toMatchObject({ code: 'omnara_invalid_argument' });
    harness.dispose();
  });
});
