import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(repoRoot, 'dist');
const tempOutDirName = `.dist-check-${process.pid}`;
const tempOutDir = join(repoRoot, tempOutDirName);
const tscBin = join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');

interface GitResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

interface GitRunner {
  command: string;
  args: string[];
}

interface GitOptions {
  cwd?: string;
  root?: string;
  git?: GitRunner;
}

const DEFAULT_GIT: GitRunner = { command: 'git', args: [] };

function git(args: string[], options: GitOptions = {}): GitResult {
  const runner = options.git ?? DEFAULT_GIT;
  const result = spawnSync(runner.command, [...runner.args, ...args], {
    cwd: options.cwd ?? repoRoot,
    encoding: 'utf8',
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
  };
}

function findGitTopLevel(options: GitOptions = {}): string | null {
  const result = git(['rev-parse', '--show-toplevel'], options);
  if (result.error !== undefined) return null;
  if (result.status !== 0) {
    if (/not a git repository/i.test(result.stderr)) return null;
    throw new Error(
      `git rev-parse --show-toplevel failed (status ${String(result.status)}): ${(
        result.stderr || result.stdout
      ).trim()}`,
    );
  }
  const top = result.stdout.trim();
  if (top === '') {
    throw new Error('git rev-parse --show-toplevel returned an empty path');
  }
  const checkoutRoot = options.root ?? repoRoot;
  const cwd = options.cwd ?? checkoutRoot;
  let realTop: string;
  let realCwd: string;
  try {
    realTop = realpathSync(top);
    realCwd = realpathSync(cwd);
  } catch (error) {
    throw new Error(`unable to resolve git top-level "${top}" for "${cwd}": ${String(error)}`);
  }
  if (realTop !== realCwd) {
    if (!existsSync(join(checkoutRoot, '.git'))) return null;
    throw new Error(`git top-level "${top}" does not match repository root "${cwd}"`);
  }
  return top;
}

function writeFakeGit(
  dir: string,
  output: { stdout?: string; stderr?: string; status?: number },
): string {
  const script = join(dir, 'fake-git.cjs');
  const stdout = output.stdout ?? '';
  const stderr = output.stderr ?? '';
  const status = output.status ?? 0;
  writeFileSync(
    script,
    `#!/usr/bin/env node\nprocess.stdout.write(${JSON.stringify(stdout)});\nprocess.stderr.write(${JSON.stringify(stderr)});\nprocess.exit(${status});\n`,
  );
  return script;
}

function listRelativeFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = join(dir, entry.name);
      return entry.isDirectory()
        ? walk(full)
        : [relative(root, full).split(sep).join('/')];
    });
  return walk(root).sort();
}

describe('dist freshness guard', () => {
  let freshFiles: Map<string, Buffer>;

  beforeAll(() => {
    rmSync(tempOutDir, { recursive: true, force: true });
    try {
      execFileSync(
        process.execPath,
        [tscBin, '-p', 'tsconfig.build.json', '--outDir', tempOutDirName],
        { cwd: repoRoot, encoding: 'utf8', stdio: 'pipe' },
      );
      freshFiles = new Map(
        listRelativeFiles(tempOutDir).map((rel) => [rel, readFileSync(join(tempOutDir, rel))]),
      );
    } catch (error) {
      rmSync(tempOutDir, { recursive: true, force: true });
      throw error;
    }
  });

  afterAll(() => {
    rmSync(tempOutDir, { recursive: true, force: true });
  });

  it('matches a clean tsc build of src/ file-for-file and byte-for-byte', () => {
    expect(tempOutDirName, 'temp build dir must be unique per process at repo-root depth').toBe(
      `.dist-check-${process.pid}`,
    );
    expect(dirname(tempOutDirName)).toBe('.');
    expect(freshFiles.size, 'fresh tsc build must emit files').toBeGreaterThan(0);
    const distFiles = listRelativeFiles(distDir);
    expect(distFiles, 'working-tree dist/ file list must match a fresh build').toEqual(
      [...freshFiles.keys()].sort(),
    );
    for (const [rel, expected] of freshFiles) {
      const actual = readFileSync(join(distDir, rel));
      expect(actual.equals(expected), `dist/${rel} must match the fresh build bytes`).toBe(true);
    }
  });

  it('is not ignored, every fresh-build file is tracked, and dist/ equals HEAD:dist', () => {
    if (findGitTopLevel() === null) {
      // Extracted tarball or git unavailable: working-tree freshness above still applies.
      return;
    }

    const ignored = git(['check-ignore', '--no-index', '-q', 'dist/index.js']);
    expect(ignored.error, 'git check-ignore must run').toBeUndefined();
    expect(ignored.status, 'dist/ must not be ignored by git').toBe(1);

    const freshPaths = [...freshFiles.keys()].map((rel) => `dist/${rel}`).sort();
    const trackedResult = git(['ls-files', '-z', '--', 'dist']);
    expect(trackedResult.error, 'git ls-files must run').toBeUndefined();
    expect(trackedResult.status).toBe(0);
    const tracked = trackedResult.stdout.split('\0').filter(Boolean).sort();
    expect(tracked, 'every fresh-build file must be tracked in git under dist/').toEqual(
      freshPaths,
    );

    const untracked = git(['ls-files', '--others', '--exclude-standard', '-z', '--', 'dist']);
    expect(untracked.error, 'git ls-files --others must run').toBeUndefined();
    expect(untracked.status).toBe(0);
    expect(
      untracked.stdout.split('\0').filter(Boolean),
      'dist/ must have no untracked files',
    ).toEqual([]);

    const headDiff = git(['diff', '--quiet', 'HEAD', '--', 'dist']);
    expect(headDiff.error, 'git diff must run').toBeUndefined();
    expect(
      headDiff.status,
      'working-tree dist/ must equal HEAD:dist (run npm run build and commit dist/)',
    ).toBe(0);
  });
});

describe('git top-level detection', () => {
  it('throws loudly when git fails for a reason other than a missing repository', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-omnara-fake-git-'));
    try {
      const script = writeFakeGit(dir, {
        stderr: "fatal: detected dubious ownership in repository at '/workspace/dsh-omnara'\n",
        status: 128,
      });
      let thrown: unknown;
      try {
        findGitTopLevel({ git: { command: process.execPath, args: [script] } });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).message).toMatch(/status 128/);
      expect((thrown as Error).message).toMatch(/dubious ownership/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('skips git checks only when git is unavailable or the directory is not a repository', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-omnara-fake-git-'));
    try {
      const notRepo = writeFakeGit(dir, {
        stderr: 'fatal: not a git repository (or any of the parent directories): .git\n',
        status: 128,
      });
      expect(findGitTopLevel({ git: { command: process.execPath, args: [notRepo] } })).toBeNull();
      expect(
        findGitTopLevel({ git: { command: join(dir, 'missing-git'), args: [] } }),
      ).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('skips git checks for a vendored copy without its own .git inside a parent repository', () => {
    const parent = mkdtempSync(join(tmpdir(), 'dsh-omnara-parent-repo-'));
    try {
      const checkout = join(parent, 'checkout');
      mkdirSync(checkout, { recursive: true });
      const parentGit = writeFakeGit(parent, { stdout: `${parent}\n`, status: 0 });
      const gitStub = { command: process.execPath, args: [parentGit] };
      expect(findGitTopLevel({ root: checkout, cwd: checkout, git: gitStub })).toBeNull();
      mkdirSync(join(checkout, '.git'));
      expect(() => findGitTopLevel({ root: checkout, cwd: checkout, git: gitStub })).toThrow(
        /does not match repository root/i,
      );
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('requires the git top-level to match a checkout that has its own .git', () => {
    const parent = mkdtempSync(join(tmpdir(), 'dsh-omnara-fake-git-'));
    try {
      const checkout = join(parent, 'checkout');
      mkdirSync(join(checkout, '.git'), { recursive: true });
      const parentGit = writeFakeGit(parent, { stdout: `${parent}\n`, status: 0 });
      expect(() =>
        findGitTopLevel({
          root: checkout,
          cwd: checkout,
          git: { command: process.execPath, args: [parentGit] },
        }),
      ).toThrow(/does not match repository root/i);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
    const realTop = findGitTopLevel();
    if (realTop !== null) {
      expect(realpathSync(realTop)).toBe(realpathSync(repoRoot));
    }
  });
});
