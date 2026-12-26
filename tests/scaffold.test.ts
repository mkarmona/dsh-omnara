import { describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import semver from 'semver';
import { parse as parseYaml } from 'yaml';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as Record<string, any>;

const DSH_PEER_RANGE = '^0.2.2-rc.5 || ^0.3.0-rc.4';
const DSH_ACCEPTED_VERSIONS = ['0.2.2-rc.5', '0.2.2', '0.3.0-rc.4', '0.3.0-rc.5', '0.3.0'] as const;
const DSH_REJECTED_VERSIONS = ['0.2.0', '0.4.0-alpha.1', '0.4.0'] as const;
const HOST_SHARED_PEERS = [
  ['@deepseek-ai/cordis', '^4.1.0', '~4.2.1'],
  ['@deepseek-ai/dsh-agent', DSH_PEER_RANGE, '0.3.0-rc.5'],
  ['@deepseek-ai/dsh-commands', DSH_PEER_RANGE, '0.3.0-rc.5'],
  ['@deepseek-ai/dsh-llm', DSH_PEER_RANGE, '0.3.0-rc.5'],
  ['@deepseek-ai/dsh-tools', DSH_PEER_RANGE, '0.3.0-rc.5'],
  ['@deepseek-ai/dsh-credentials', DSH_PEER_RANGE, '0.3.0-rc.5'],
  ['@deepseek-ai/schemastery', '^3.19.0', '~3.20.1'],
] as const;

function ensureDist(): void {
  if (
    existsSync(join(repoRoot, 'dist/index.js')) &&
    existsSync(join(repoRoot, 'dist/index.d.ts'))
  ) {
    return;
  }
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npm, ['run', 'build'], { cwd: repoRoot, encoding: 'utf8' });
}

function listFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}


function sentenceCount(text: string): number {
  return (text.match(/[.!?](?:\s|$)/gu) ?? []).length;
}

function attributeOf(tagAttributes: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tagAttributes);
  return match?.[1];
}

function assertTextFreeSelfContainedSvg(svg: string, label: string): void {
  const trimmed = svg.trim();
  expect(trimmed, `${label} root element`).toMatch(/^<svg\b/i);
  expect(trimmed, `${label} closing tag`).toMatch(/<\/svg>$/i);
  expect(trimmed, `${label} xmlns`).toMatch(/xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i);

  for (const element of ['text', 'script', 'style', 'image', 'foreignObject']) {
    expect(trimmed, `${label} must not contain <${element}>`).not.toMatch(
      new RegExp(`<${element}\\b`, 'i'),
    );
  }
  expect(trimmed, `${label} must not have event handlers`).not.toMatch(/\son[a-z]+\s*=/i);
  expect(trimmed, `${label} must not animate`).not.toMatch(
    /<(?:animate|animateTransform|animateMotion|animateColor|set|discard)\b/i,
  );
  expect(trimmed, `${label} must not reference remote resources`).not.toMatch(
    /(?:href|xlink:href)\s*=\s*["']https?:/i,
  );
  expect(trimmed, `${label} must not reference remote url()`).not.toMatch(/url\(\s*["']?https?:/i);
  expect(trimmed, `${label} must not reference fonts`).not.toMatch(/font-family|@font-face/i);
}

function svgOpenTag(svg: string): string {
  const match = /^<svg\b([^>]*)>/i.exec(svg.trim());
  expect(match, 'svg opening tag').not.toBeNull();
  return match?.[1] ?? '';
}

function lengthOf(raw: string | undefined, canvas: number): number {
  if (raw === undefined) return 0;
  const trimmed = raw.trim();
  const value = Number.parseFloat(trimmed);
  if (Number.isNaN(value)) return 0;
  if (trimmed.endsWith('%')) return (value / 100) * canvas;
  return value;
}

function hasFullCanvasBackground(svg: string, viewBoxSize: number): boolean {
  const threshold = viewBoxSize * 0.78;
  for (const match of svg.matchAll(/<rect\b([^>]*)>/gi)) {
    const rectAttrs = match[1] ?? '';
    const width = lengthOf(attributeOf(rectAttrs, 'width'), viewBoxSize);
    const height = lengthOf(attributeOf(rectAttrs, 'height'), viewBoxSize);
    if (width >= threshold && height >= threshold) return true;
  }
  for (const match of svg.matchAll(/<path\b([^>]*)>/gi)) {
    const pathAttrs = match[1] ?? '';
    const d = attributeOf(pathAttrs, 'd');
    if (d === undefined) continue;
    const normalized = d.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
    const numbers = normalized.match(/-?\d*\.?\d+/g)?.map(Number) ?? [];
    if (numbers.length < 4) continue;
    const min = Math.min(...numbers);
    const max = Math.max(...numbers);
    if (min <= viewBoxSize * 0.1 && max >= threshold) return true;
  }
  return false;
}

describe('batch 0 bundle manifest', () => {
  it('declares an ESM dsh bundle named dsh-omnara', () => {
    expect(pkg.name).toBe('dsh-omnara');
    expect(pkg.type).toBe('module');
    expect(semver.valid(pkg.version)).not.toBeNull();
    expect(pkg.version).toBe('0.8.0');
    expect(pkg.dsh).toEqual({ bundle: { patch: './cordis.patch.yml' } });
    expect(pkg.main).toBe('./dist/index.js');
    expect(pkg.types).toBe('./dist/index.d.ts');
  });

  it('declares a prerelease-aware engines.dsh range and Node >= 22', () => {
    expect(pkg.engines?.dsh).toBe('^0.2.2-rc.5 || ^0.3.0-rc.4');
    const dshRange = pkg.engines.dsh as string;
    expect(semver.validRange(dshRange)).not.toBeNull();
    for (const accepted of DSH_ACCEPTED_VERSIONS) {
      expect(semver.satisfies(accepted, dshRange), `engines.dsh accepts ${accepted}`).toBe(true);
    }
    for (const rejected of DSH_REJECTED_VERSIONS) {
      expect(semver.satisfies(rejected, dshRange), `engines.dsh rejects ${rejected}`).toBe(false);
    }
    expect(semver.satisfies('0.3.1', dshRange)).toBe(true);
    expect(semver.satisfies('0.2.1', dshRange)).toBe(false);
    expect(semver.satisfies('0.2.2-rc.4', dshRange)).toBe(false);

    expect(typeof pkg.engines?.node).toBe('string');
    const nodeRange = pkg.engines.node as string;
    expect(semver.satisfies('22.0.0', nodeRange)).toBe(true);
    expect(semver.satisfies('24.24.0', nodeRange)).toBe(true);
    expect(semver.satisfies('20.19.9', nodeRange)).toBe(false);
  });

  it('keeps the SDK runtime dependency separate from host-shared peers', () => {
    expect(pkg.dependencies?.['@omnara/sdk']).toBe('0.1.67');

    for (const [name, peerRange, devRange] of HOST_SHARED_PEERS) {
      expect(pkg.peerDependencies?.[name], `${name} peerDependency`).toBe(peerRange);
      expect(pkg.devDependencies?.[name], `${name} devDependency`).toBe(devRange);
      expect(pkg.dependencies?.[name], `${name} must not be a runtime dependency`).toBeUndefined();
    }
    for (const name of [
      '@deepseek-ai/dsh-agent',
      '@deepseek-ai/dsh-commands',
      '@deepseek-ai/dsh-llm',
      '@deepseek-ai/dsh-tools',
      '@deepseek-ai/dsh-credentials',
    ]) {
      const peerRange = pkg.peerDependencies?.[name] as string;
      for (const accepted of DSH_ACCEPTED_VERSIONS) {
        expect(semver.satisfies(accepted, peerRange), `${name} peer accepts ${accepted}`).toBe(true);
      }
      for (const rejected of DSH_REJECTED_VERSIONS) {
        expect(semver.satisfies(rejected, peerRange), `${name} peer rejects ${rejected}`).toBe(false);
      }
    }
    expect(semver.satisfies('4.1.0', pkg.peerDependencies?.['@deepseek-ai/cordis'])).toBe(true);
    expect(semver.satisfies('4.2.1', pkg.peerDependencies?.['@deepseek-ai/cordis'])).toBe(true);
    expect(semver.satisfies('4.0.0', pkg.peerDependencies?.['@deepseek-ai/cordis'])).toBe(false);
    expect(semver.satisfies('3.19.0', pkg.peerDependencies?.['@deepseek-ai/schemastery'])).toBe(true);
    expect(semver.satisfies('3.20.1', pkg.peerDependencies?.['@deepseek-ai/schemastery'])).toBe(true);
    expect(semver.satisfies('3.18.0', pkg.peerDependencies?.['@deepseek-ai/schemastery'])).toBe(false);
    expect(pkg.peerDependenciesMeta?.['@deepseek-ai/dsh-commands']).toEqual({ optional: true });
  });

  it('declares top-level icon and standard repository metadata', () => {
    expect(pkg.icon).toBe('icon.svg');
    expect(existsSync(join(repoRoot, pkg.icon as string))).toBe(true);
    expect(pkg.repository).toEqual({
      type: 'git',
      url: 'git+https://github.com/mkarmona/dsh-omnara.git',
    });
    expect(pkg.homepage).toBe('https://github.com/mkarmona/dsh-omnara#readme');
    expect(pkg.bugs).toEqual({ url: 'https://github.com/mkarmona/dsh-omnara/issues' });
    expect(pkg.keywords).toEqual([
      'deepseek-harness',
      'dsh',
      'cordis',
      'plugin',
      'omnara',
      'agents',
    ]);
  });

  it('defines real test, typecheck, and build scripts', () => {
    expect(pkg.scripts?.test).toMatch(/\S/);
    expect(pkg.scripts?.typecheck).toMatch(/\S/);
    expect(pkg.scripts?.build).toMatch(/\S/);
  });

  it('exports runtime metadata resources whose targets all exist', () => {
    ensureDist();
    expect(pkg.exports).toMatchObject({
      '.': { types: './dist/index.d.ts', default: './dist/index.js' },
      './locale/*.json': './locale/*.json',
      './icon': './icon.svg',
    });

    const directTargets: Array<[string, string]> = [
      ['exports["."].types', pkg.exports['.'].types],
      ['exports["."].default', pkg.exports['.'].default],
      ['exports["./icon"]', pkg.exports['./icon']],
    ];
    for (const [label, target] of directTargets) {
      expect(typeof target, label).toBe('string');
      expect(existsSync(join(repoRoot, target)), `${label} -> ${target}`).toBe(true);
    }
    expect(pkg.exports['./locale/*.json']).toBe('./locale/*.json');
    expect(existsSync(join(repoRoot, 'locale/en.json')), 'locale/en.json exists').toBe(true);

    for (const [key, target] of Object.entries(pkg.exports)) {
      if (key === '.') {
        const entry = target as { types?: string; default?: string };
        expect(typeof entry.types).toBe('string');
        expect(typeof entry.default).toBe('string');
      } else if (key === './locale/*.json') {
        expect(target).toBe('./locale/*.json');
      } else {
        expect(typeof target, `exports[${key}]`).toBe('string');
        expect(existsSync(join(repoRoot, target as string)), `exports[${key}] -> ${target}`).toBe(
          true,
        );
      }
    }
  });

  it('ships every required file and asset in the package file list', () => {
    const requiredFiles = [
      'dist',
      'cordis.patch.yml',
      'locale/*.json',
      'docs',
      'icon.svg',
      'README.md',
      'CHANGELOG.md',
      'LICENSE',
    ];
    for (const entry of requiredFiles) {
      expect(pkg.files, `files includes ${entry}`).toContain(entry);
    }
    expect(pkg.files, 'files excludes internal docs/superpowers').toContain('!docs/superpowers');
    expect(pkg.files, 'files excludes repo-only staged CI templates').toContain('!docs/ci');
    expect(pkg.files, 'files excludes repo-only maintainer checklist').toContain(
      '!docs/LIVE-CHECKLIST.md',
    );
    expect(existsSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'))).toBe(true);
    expect(pkg.files, 'VERSIONING.md is repo-only policy').not.toContain('VERSIONING.md');
    expect(pkg.files, 'scripts/ is repo-only (manual live smoke)').not.toContain('scripts');
    expect(pkg.files, 'scripts/live-smoke.mjs is repo-only').not.toContain('scripts/live-smoke.mjs');
    expect(pkg.license).toBe('MIT');
    expect(existsSync(join(repoRoot, 'LICENSE'))).toBe(true);
  });

  it('packs only runtime/metadata files and never tests, internal docs, or secrets', () => {
    ensureDist();
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const output = execFileSync(npm, ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    const parsed = JSON.parse(output) as Array<{ files?: Array<{ path: string }> }>;
    const packedPaths = (parsed[0]?.files ?? []).map((file) => file.path);
    expect(packedPaths.length).toBe(149);

    for (const required of [
      'cordis.patch.yml',
      'locale/en.json',
      'docs/DETAIL.md',
      'docs/preview.svg',
      'CHANGELOG.md',
      'icon.svg',
      'README.md',
      'LICENSE',
      'dist/index.js',
      'dist/index.d.ts',
      'dist/presentation.js',
      'dist/tools/interactions.js',
      'dist/tools/artifacts.js',
      'dist/tools/memory.js',
      'dist/tools/agent-config.js',
      'dist/tools/usage.js',
      'dist/wake-bridge.js',
      'dist/commands.js',
      'dist/commands.d.ts',
    ]) {
      expect(packedPaths, `packed file list must include ${required}`).toContain(required);
    }

    for (const packedPath of packedPaths) {
      expect(packedPath, `tests must not be packed: ${packedPath}`).not.toMatch(/^(tests?|coverage)\//);
      expect(packedPath, `internal docs must not be packed: ${packedPath}`).not.toMatch(
        /^docs\/superpowers\//,
      );
      expect(packedPath, `staged CI templates must not be packed: ${packedPath}`).not.toMatch(
        /^docs\/ci\//,
      );
      expect(packedPath, `repo-only policy docs must not be packed: ${packedPath}`).not.toBe(
        'VERSIONING.md',
      );
      expect(
        packedPath,
        `maintainer live checklist must not be packed: ${packedPath}`,
      ).not.toBe('docs/LIVE-CHECKLIST.md');
      expect(packedPath, `manual live-smoke script must not be packed: ${packedPath}`).not.toMatch(
        /^scripts\//,
      );
      expect(packedPath, `manual live-smoke script must not be packed: ${packedPath}`).not.toBe(
        'scripts/live-smoke.mjs',
      );
      expect(packedPath, `script typecheck config must not be packed: ${packedPath}`).not.toBe(
        'tsconfig.scripts.json',
      );
      expect(packedPath, `secrets must not be packed: ${packedPath}`).not.toMatch(
        /\.env|\.pem$|\.key$|\.tgz$/,
      );
    }
  });

  it('inserts a dsh-omnara row from cordis.patch.yml', () => {
    const patch = parseYaml(readFileSync(join(repoRoot, 'cordis.patch.yml'), 'utf8')) as unknown;
    expect(Array.isArray(patch)).toBe(true);

    const rows = (patch as unknown[]).flatMap((entry) => {
      if (entry !== null && typeof entry === 'object' && 'insert' in entry) {
        const insert = (entry as { insert?: unknown }).insert;
        if (Array.isArray(insert)) return insert as unknown[];
      }
      return [];
    });

    const row = rows.find(
      (candidate): candidate is { id: string; name: string } =>
        candidate !== null &&
        typeof candidate === 'object' &&
        (candidate as { name?: unknown }).name === 'dsh-omnara',
    );
    expect(row).toBeDefined();
    expect(typeof row?.id).toBe('string');
    expect(row?.id.length).toBeGreaterThan(0);
    expect(pkg.dsh?.bundle?.patch).toBe('./cordis.patch.yml');
    expect(existsSync(join(repoRoot, 'cordis.patch.yml'))).toBe(true);
    const indexSource = readFileSync(join(repoRoot, 'src/index.ts'), 'utf8');
    const pluginName = /export const name = '([^']+)';/.exec(indexSource)?.[1];
    expect(pluginName).toBe('dsh-omnara');
    expect(row?.name).toBe(pluginName);
    expect(row?.id).toBe(pluginName);
  });
});

describe('batch 0 dsh-doc metadata and artwork', () => {
  it('provides a concise 2-sentence locale/en.json description within the 300-char cap', () => {
    const localePath = join(repoRoot, 'locale/en.json');
    expect(existsSync(localePath)).toBe(true);
    const locale = JSON.parse(readFileSync(localePath, 'utf8')) as {
      meta?: { title?: unknown; description?: unknown; detail?: unknown };
    };

    expect(locale.meta?.title).toBe('Omnara agents');
    const title = locale.meta?.title as string;
    expect(title[0]).toBe(title[0]?.toUpperCase());
    const remainderWords = title.slice(1).split(/\s+/u).filter(Boolean);
    for (const word of remainderWords) {
      expect(word, `title word "${word}" must be sentence case`).toBe(word.toLowerCase());
    }

    expect(typeof locale.meta?.description).toBe('string');
    const description = locale.meta?.description as string;
    expect(description.length).toBeGreaterThan(80);
    expect(description.length, 'locale description must stay <= 300 chars').toBeLessThanOrEqual(300);
    expect(sentenceCount(description), 'locale description must be <= 2 sentences').toBeLessThanOrEqual(2);
    expect(description).toContain('Omnara');
    expect(description).toMatch(/DeepSeek Harness|dsh/);
    expect(description).toContain('ask-destructive');
    expect(description).toMatch(/archive|delete/i);
    expect(description).not.toMatch(/\.\.\.|…/);
    expect(locale.meta?.detail).toBe('docs/DETAIL.md');
    expect(existsSync(join(repoRoot, locale.meta?.detail as string))).toBe(true);
  });

  it('keeps package.json description tight (<=300 chars, <=2 sentences) with no lock description drift', () => {
    const description = pkg.description as string;
    expect(typeof description).toBe('string');
    expect(description.length).toBeGreaterThan(80);
    expect(description.length, 'package description must stay <= 300 chars').toBeLessThanOrEqual(300);
    expect(sentenceCount(description), 'package description must be <= 2 sentences').toBeLessThanOrEqual(2);
    expect(description).toContain('Omnara');
    expect(description).toMatch(/DeepSeek Harness|dsh/);
    expect(description).toContain('ask-destructive');
    expect(description).not.toMatch(/\.\.\.|…/);
    const locale = JSON.parse(readFileSync(join(repoRoot, 'locale/en.json'), 'utf8')) as {
      meta?: { description?: string };
    };
    expect(description).toBe(locale.meta?.description);
    const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8')) as {
      version?: string;
      packages?: Record<string, { version?: string; description?: string }>;
    };
    expect(lock.version).toBe('0.8.0');
    expect(lock.packages?.['']?.version).toBe('0.8.0');
    expect(lock.packages?.['']?.description).toBeUndefined();
  });

  it('provides docs/DETAIL.md as a small single-image document', () => {
    const detailPath = join(repoRoot, 'docs/DETAIL.md');
    expect(existsSync(detailPath)).toBe(true);
    expect(statSync(detailPath).size).toBeLessThan(1024 * 1024);

    const content = readFileSync(detailPath, 'utf8');
    const lines = content.split(/\r?\n/u).filter((line) => line.trim().length > 0);
    expect(lines, 'DETAIL.md must contain exactly one line').toHaveLength(1);
    const imageLine = lines[0]?.trim() ?? '';
    const match = /^!\[([^\]]+)\]\(([^)]+)\)$/u.exec(imageLine);
    expect(match, 'DETAIL.md must contain exactly one markdown image line').not.toBeNull();

    const altText = match?.[1]?.trim() ?? '';
    const imageTarget = match?.[2]?.trim() ?? '';
    expect(altText.length).toBeGreaterThanOrEqual(8);
    expect(imageTarget).not.toMatch(/^(?:https?:|data:|\/)/iu);
    expect(existsSync(join(repoRoot, 'docs', imageTarget))).toBe(true);
  });

  it('provides a self-contained text-free 640x300 docs/preview.svg', () => {
    const previewPath = join(repoRoot, 'docs/preview.svg');
    expect(existsSync(previewPath)).toBe(true);
    expect(statSync(previewPath).size).toBeLessThan(1024 * 1024);

    const svg = readFileSync(previewPath, 'utf8');
    assertTextFreeSelfContainedSvg(svg, 'docs/preview.svg');
    const attrs = svgOpenTag(svg);
    expect(attributeOf(attrs, 'width')).toBe('640');
    expect(attributeOf(attrs, 'height')).toBe('300');
    expect(attributeOf(attrs, 'viewBox')).toBe('0 0 640 300');
  });

  it('provides a self-contained 36x36 icon.svg without a tile or background', () => {
    const iconPath = join(repoRoot, 'icon.svg');
    expect(existsSync(iconPath)).toBe(true);
    expect(statSync(iconPath).size).toBeLessThanOrEqual(256 * 1024);

    const svg = readFileSync(iconPath, 'utf8');
    assertTextFreeSelfContainedSvg(svg, 'icon.svg');
    const attrs = svgOpenTag(svg);
    expect(attributeOf(attrs, 'width')).toBe('36');
    expect(attributeOf(attrs, 'height')).toBe('36');
    expect(attributeOf(attrs, 'viewBox')).toBe('0 0 36 36');

    expect(hasFullCanvasBackground(svg, 36), 'icon.svg must not draw a tile/background').toBe(false);
  });

  it('detects full-bleed rect and path backgrounds', () => {
    expect(hasFullCanvasBackground('<svg><rect width="36" height="36" fill="#fff"/></svg>', 36)).toBe(
      true,
    );
    expect(
      hasFullCanvasBackground('<svg><path d="M0 0h36v36H0z" fill="#fff"/></svg>', 36),
    ).toBe(true);
    expect(
      hasFullCanvasBackground('<svg><path d="M0,0 H36 V36 H0 Z" fill="#fff"/></svg>', 36),
    ).toBe(true);
    expect(
      hasFullCanvasBackground('<svg><rect width="100%" height="100%" fill="#fff"/></svg>', 36),
    ).toBe(true);
    expect(
      hasFullCanvasBackground('<svg><rect width="36px" height="36px" fill="#fff"/></svg>', 36),
    ).toBe(true);
    expect(
      hasFullCanvasBackground('<svg><path d="M36 0H0v36h36z" fill="#fff"/></svg>', 36),
    ).toBe(true);
    expect(
      hasFullCanvasBackground('<svg><path d="M0 36H36V0H0z" fill="#fff"/></svg>', 36),
    ).toBe(true);
    expect(
      hasFullCanvasBackground(
        '<svg><path d="M11 9h14a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5H15.2L10 28v-3.2A5 5 0 0 1 6 20v-6a5 5 0 0 1 5-5Z" fill="#2f6fed"/></svg>',
        36,
      ),
    ).toBe(false);
  });
});


function createApplyFakeContext() {
  const registeredTools: Array<{ name: string; description: string }> = [];
  const toolDisposers: Array<ReturnType<typeof vi.fn>> = [];
  const disposeLog: string[] = [];
  const register = vi.fn((tool: { name: string; description: string }) => {
    const dispose = vi.fn(() => {
      disposeLog.push(tool.name);
    });
    registeredTools.push(tool);
    toolDisposers.push(dispose);
    return dispose;
  });
  const onDisposer = vi.fn(() => {
    disposeLog.push('permission-gate');
    return true;
  });
  const on = vi.fn((_event: string, _listener: unknown) => onDisposer);
  let cleanup: (() => unknown) | undefined;
  const effect = vi.fn((fn: () => (() => unknown) | void) => {
    const disposer = fn();
    cleanup = typeof disposer === 'function' ? disposer : undefined;
    return async () => {
      await cleanup?.();
    };
  });
  const provide = vi.fn((_name: string, _value: unknown) => vi.fn());
  const credentials = {
    resolve: vi.fn(),
    describe: vi.fn(),
    set: vi.fn(),
    unset: vi.fn(),
  };
  const ctx = {
    on,
    once: vi.fn(),
    emit: vi.fn(),
    effect,
    plugin: vi.fn(),
    provide,
    tools: { register },
    credentials,
    server: { listen: vi.fn() },
    http: { createServer: vi.fn() },
  };
  return {
    ctx,
    register,
    registeredTools,
    on,
    onDisposer,
    effect,
    provide,
    credentials,
    toolDisposers,
    disposeLog,
    cleanup: () => cleanup?.(),
  };
}

describe('batch 0 config schema', () => {
  it('pins every spec 5.1 default', async () => {
    const { Config } = await import('../src/config.js');
    const defaults = Config({});

    expect(defaults.apiBaseUrl).toBe('https://api.omnara.com/v1');
    expect(defaults.issuerUrl).toBe('https://app.omnara.com');
    expect(defaults.credentialRefName).toBe('OMNARA_TOKEN');
    expect(defaults.permissionMode).toBe('ask-destructive');
    expect(defaults.maxEventsPerRead).toBe(50);
    expect(defaults.maxEventTextBytes).toBe(65_536);
    expect(defaults.maxRenderTextChars).toBe(4_096);
    expect(defaults.maxResponseBytes).toBe(131_072);
    expect(defaults.maxActiveStreams).toBe(8);
    expect(defaults.streamIdleTtlMs).toBe(900_000);
    expect(defaults.streamDeltas).toBe(false);
    expect(defaults.defaultWaitTimeoutMs).toBe(30_000);
    expect(defaults.maxPollWaitMs).toBe(30_000);
    expect(defaults.maxPendingLogins).toBe(5);
    expect(defaults.allowInsecureHttp).toBe(false);
    expect(defaults.notifyDebounceMs).toBe(1_500);
    expect(defaults.maxAutoWakesPerHour).toBe(30);
    expect(defaults.defaultOrgId).toBeUndefined();
    expect(defaults.defaultProjectId).toBeUndefined();
    expect(defaults.tokenName).toBeUndefined();
  });

  it('bounds the Batch 6 wake-bridge config keys (notifyDebounceMs, maxAutoWakesPerHour)', async () => {
    const { Config } = await import('../src/config.js');
    expect(Config({ notifyDebounceMs: 0 }).notifyDebounceMs).toBe(0);
    expect(Config({ notifyDebounceMs: 60_000 }).notifyDebounceMs).toBe(60_000);
    expect(() => Config({ notifyDebounceMs: -1 })).toThrow();
    expect(() => Config({ notifyDebounceMs: 60_001 })).toThrow();
    expect(() => Config({ notifyDebounceMs: 1.5 })).toThrow();
    expect(Config({ maxAutoWakesPerHour: 1 }).maxAutoWakesPerHour).toBe(1);
    expect(Config({ maxAutoWakesPerHour: 1_000 }).maxAutoWakesPerHour).toBe(1_000);
    expect(() => Config({ maxAutoWakesPerHour: 0 })).toThrow();
    expect(() => Config({ maxAutoWakesPerHour: 1_001 })).toThrow();
    expect(() => Config({ maxAutoWakesPerHour: 2.5 })).toThrow();
    expect(Config({}).streamDeltas).toBe(false);
    expect(Config({ streamDeltas: true }).streamDeltas).toBe(true);
    expect(Config({ streamDeltas: false }).streamDeltas).toBe(false);
    expect(() => Config({ streamDeltas: 'yes' } as never)).toThrow();
  });

  it('accepts optional org, project, and token name values', async () => {
    const { Config } = await import('../src/config.js');
    const config = Config({
      defaultOrgId: 'org_123',
      defaultProjectId: 'proj_456',
      tokenName: 'dsh-omnara (laptop)',
    });

    expect(config.defaultOrgId).toBe('org_123');
    expect(config.defaultProjectId).toBe('proj_456');
    expect(config.tokenName).toBe('dsh-omnara (laptop)');
  });

  it('accepts all four permissionMode values with ask-destructive default', async () => {
    const { Config } = await import('../src/config.js');
    expect(Config({}).permissionMode).toBe('ask-destructive');
    for (const mode of ['ask-destructive', 'ask-mutating', 'ask-all', 'allow-all'] as const) {
      expect(Config({ permissionMode: mode }).permissionMode).toBe(mode);
    }
    expect(() => Config({ permissionMode: 'nope' } as never)).toThrow();
  });

  it('rejects invalid field values through the schema', async () => {
    const { Config } = await import('../src/config.js');

    expect(() => Config({ permissionMode: 'bogus' } as never)).toThrow();
    expect(() => Config({ credentialRefName: 'not-a-valid-ref' })).toThrow();
    expect(() => Config({ tokenName: 'x'.repeat(65) })).toThrow();
    expect(Config({ maxEventsPerRead: 500 }).maxEventsPerRead).toBe(500);
    expect(Config({}).maxEventsPerRead).toBe(50);
    expect(() => Config({ maxEventsPerRead: 501 })).toThrow();
    expect(() => Config({ defaultWaitTimeoutMs: 120_001 })).toThrow();
    expect(() => Config({ maxPollWaitMs: 120_001 })).toThrow();
    expect(() => Config({ maxPendingLogins: 21 })).toThrow();
  });

  it('returns structured issues for field errors from Standard Schema validation', async () => {
    const { Config } = await import('../src/config.js');
    const validate = (value: unknown) =>
      Config['~standard'].validate(value) as {
        issues?: ReadonlyArray<{ message?: string }>;
        value?: Record<string, unknown>;
      };

    const invalidMode = validate({ permissionMode: 'bogus' });
    expect(invalidMode.issues?.length ?? 0).toBeGreaterThan(0);

    const invalidRef = validate({ credentialRefName: 'not-a-valid-ref' });
    expect(invalidRef.issues?.length ?? 0).toBeGreaterThan(0);

    const validDefaults = validate({});
    expect(validDefaults.issues).toBeUndefined();
    expect(validDefaults.value?.apiBaseUrl).toBe('https://api.omnara.com/v1');

    const httpField = validate({ apiBaseUrl: 'http://api.omnara.test/v1' });
    expect(httpField.issues).toBeUndefined();
    expect(httpField.value?.apiBaseUrl).toBe('http://api.omnara.test/v1');
  });

  it('enforces https from apply() with the loopback opt-in allowance', async () => {
    const { Config, assertSecureUrls } = await import('../src/config.js');
    const { apply } = await import('../src/index.js');
    expect(typeof assertSecureUrls).toBe('function');

    const badApi = Config({ apiBaseUrl: 'http://api.omnara.test/v1' });
    expect(() => assertSecureUrls(badApi)).toThrow(/https/i);
    expect(() => apply({} as never, badApi)).toThrow(/https/i);

    const badIssuer = Config({ issuerUrl: 'http://app.omnara.test' });
    expect(() => apply({} as never, badIssuer)).toThrow(/https/i);

    const nonLoopbackAllowed = Config({
      apiBaseUrl: 'http://api.omnara.test/v1',
      allowInsecureHttp: true,
    });
    expect(() => apply({} as never, nonLoopbackAllowed)).toThrow(/loopback|https/i);

    const local = Config({
      apiBaseUrl: 'http://127.0.0.1:4010/v1',
      issuerUrl: 'http://localhost:4011',
      allowInsecureHttp: true,
    });
    expect(local.apiBaseUrl).toBe('http://127.0.0.1:4010/v1');
    expect(local.issuerUrl).toBe('http://localhost:4011');
    const fake = createApplyFakeContext();
    expect(apply(fake.ctx as never, local)).toBeUndefined();
    expect(fake.register).toHaveBeenCalledTimes(23);
  });
});

describe('batch 0 iOS R1 constraints', () => {
  it('keeps src free of forbidden imports, dynamic execution, and OS service assumptions', () => {
    const srcDir = join(repoRoot, 'src');
    const sourceFiles = listFiles(srcDir).filter((file) => /\.[cm]?[jt]sx?$/.test(file));
    expect(sourceFiles.length).toBeGreaterThan(0);

    const forbiddenModules = new Set([
      'http',
      'https',
      'http2',
      'net',
      'tls',
      'dgram',
      'child_process',
      'worker_threads',
      'cluster',
      'dns',
      'fs',
      'fs/promises',
    ]);

    const findings: string[] = [];
    for (const file of sourceFiles) {
      const rel = relative(repoRoot, file);
      const text = readFileSync(file, 'utf8');
      const specifiers = new Set<string>();
      for (const pattern of [/\bfrom\s*['"]([^'"]+)['"]/g, /\bimport\s*['"]([^'"]+)['"]/g]) {
        for (const match of text.matchAll(pattern)) {
          const specifier = match[1];
          if (specifier !== undefined) specifiers.add(specifier);
        }
      }
      for (const specifier of specifiers) {
        const normalized = specifier.startsWith('node:') ? specifier.slice('node:'.length) : specifier;
        if (forbiddenModules.has(normalized)) {
          findings.push(`${rel}: forbidden import "${specifier}"`);
        }
      }
      if (/\bimport\s*\(/.test(text)) findings.push(`${rel}: dynamic import()`);
      if (/\bcreateRequire\b/.test(text)) findings.push(`${rel}: createRequire`);
      if (/\beval\s*\(/.test(text)) findings.push(`${rel}: eval`);
      if (/\bFunction\b/.test(text)) findings.push(`${rel}: Function`);
      if (/\b(?:launchd|systemd|omnarad)\b/i.test(text)) {
        findings.push(`${rel}: OS service reference`);
      }
    }

    expect(findings).toEqual([]);
  });

  it('uses only the apply plugin export form without a default export', async () => {
    const indexSource = readFileSync(join(repoRoot, 'src/index.ts'), 'utf8');
    expect(indexSource).not.toMatch(/\bexport\s+default\b/u);
    expect(indexSource).not.toMatch(/\bclass\s+\w+\s+extends\s+Service\b/u);
    expect(indexSource).toMatch(/\bexport\s+function\s+apply\b/u);

    const mod = await import('../src/index.js');
    expect('default' in mod).toBe(false);
    expect(Object.keys(mod).sort()).toEqual(['Config', 'apply', 'inject', 'name']);
  });

  it('applies cleanly with Batch 1, Batch 2, Batch 3, Batch 4, and Batch 4b registrations and zero listeners, timers, or streams', async () => {
    const { apply, name, inject, Config } = await import('../src/index.js');
    expect(name).toBe('dsh-omnara');
    expect(inject).toEqual(['tools', 'credentials']);
    expect(typeof apply).toBe('function');
    expect(Config).toBeDefined();

    const fake = createApplyFakeContext();
    const ctx = fake.ctx;
    const config = Config({});
    const timerAndNetworkSpies = [
      vi.spyOn(globalThis, 'setTimeout'),
      vi.spyOn(globalThis, 'setInterval'),
      vi.spyOn(globalThis, 'setImmediate'),
      vi.spyOn(globalThis, 'fetch'),
    ];
    const processListeners = () =>
      process.eventNames().map((event) => [event, process.listenerCount(event)] as const);
    const listenersBefore = processListeners();

    try {
      const result = apply(ctx as never, config);

      expect(result).toBeUndefined();
      for (const spy of timerAndNetworkSpies) expect(spy).not.toHaveBeenCalled();

      expect(fake.register).toHaveBeenCalledTimes(23);
      expect(fake.registeredTools.map((tool) => tool.name).sort()).toEqual([
        'omnara_agent_backlog',
        'omnara_agent_config',
        'omnara_archive_agent',
        'omnara_artifact',
        'omnara_auth_status',
        'omnara_cancel_agent',
        'omnara_get_agent',
        'omnara_interactions',
        'omnara_launch_agent',
        'omnara_list_agents',
        'omnara_list_projects',
        'omnara_list_resources',
        'omnara_login_poll',
        'omnara_login_start',
        'omnara_logout',
        'omnara_memory_files',
        'omnara_memory_stores',
        'omnara_read_timeline',
        'omnara_send_message',
        'omnara_tokens',
        'omnara_usage',
        'omnara_wait_for_update',
        'omnara_watch_agent',
      ]);
      expect(fake.on).toHaveBeenCalledTimes(1);
      expect(fake.on.mock.calls[0]?.[0]).toBe('tools/pre-execute');
      expect(typeof fake.on.mock.calls[0]?.[1]).toBe('function');
      expect(ctx.once).not.toHaveBeenCalled();
      expect(ctx.emit).not.toHaveBeenCalled();
      expect(fake.effect).toHaveBeenCalledTimes(1);
      expect(ctx.plugin).not.toHaveBeenCalled();
      expect(fake.provide).toHaveBeenCalledTimes(1);
      expect(fake.provide.mock.calls[0]?.[0]).toBe('omnara');
      const service = fake.provide.mock.calls[0]?.[1] as {
        dispose: () => void;
        getSessionScope: () => { orgId?: string; projectId?: string };
        setSessionScope: (scope: { orgId?: string; projectId?: string }) => void;
        loginStore: {
          add: (input: {
            deviceCode: string;
            tokenEndpoint: string;
            clientId: string;
            intervalSeconds: number;
            expiresAt: number;
          }) => string;
          size: number;
        };
      };
      expect(typeof service?.dispose).toBe('function');
      expect(service.loginStore.size).toBe(0);
      expect(service.getSessionScope()).toEqual({});
      service.setSessionScope({ orgId: 'org_session', projectId: 'proj_session' });
      expect(service.getSessionScope()).toEqual({ orgId: 'org_session', projectId: 'proj_session' });
      service.loginStore.add({
        deviceCode: 'device_code_apply_dispose',
        tokenEndpoint: 'https://app.omnara.com/oauth/token',
        clientId: 'omnara-cli',
        intervalSeconds: 5,
        expiresAt: Date.now() + 60_000,
      });
      expect(service.loginStore.size).toBe(1);

      expect(fake.credentials.resolve).not.toHaveBeenCalled();
      expect(fake.credentials.describe).not.toHaveBeenCalled();
      expect(fake.credentials.set).not.toHaveBeenCalled();
      expect(fake.credentials.unset).not.toHaveBeenCalled();
      expect(ctx.server.listen).not.toHaveBeenCalled();
      expect(ctx.http.createServer).not.toHaveBeenCalled();
      expect(processListeners()).toEqual(listenersBefore);

      fake.cleanup();
      for (const dispose of fake.toolDisposers) expect(dispose).toHaveBeenCalledTimes(1);
      expect(fake.onDisposer).toHaveBeenCalledTimes(1);
      expect(service.getSessionScope()).toEqual({});
      expect(service.loginStore.size).toBe(0);
      for (const spy of timerAndNetworkSpies) expect(spy).not.toHaveBeenCalled();
      expect(processListeners()).toEqual(listenersBefore);
    } finally {
      for (const spy of timerAndNetworkSpies) spy.mockRestore();
    }
  });

  it('disposes every tool in exact reverse registration order, then the gate, then the service', async () => {
    const { apply, Config } = await import('../src/index.js');
    const fake = createApplyFakeContext();
    apply(fake.ctx as never, Config({}));

    const service = fake.provide.mock.calls[0]?.[1] as { dispose: () => void };
    const originalDispose = service.dispose.bind(service);
    const serviceDispose = vi.spyOn(service, 'dispose').mockImplementation(() => {
      fake.disposeLog.push('service.dispose');
      originalDispose();
    });

    fake.cleanup();

    const reverseRegistration = fake.registeredTools.map((tool) => tool.name).reverse();
    expect(fake.disposeLog).toEqual([
      ...reverseRegistration,
      'permission-gate',
      'service.dispose',
    ]);
    const artifactIndex = fake.disposeLog.indexOf('omnara_artifact');
    expect(fake.disposeLog.indexOf('omnara_memory_stores')).toBeLessThan(artifactIndex);
    expect(fake.disposeLog.indexOf('omnara_memory_files')).toBeLessThan(artifactIndex);
    expect(serviceDispose).toHaveBeenCalledTimes(1);
  });
});
