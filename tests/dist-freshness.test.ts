import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(repoRoot, 'dist');
const tempOutDir = join(repoRoot, '.dist-check');
const tscBin = join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');

interface GitResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

function git(args: string[]): GitResult {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
  };
}

function findGitTopLevel(): string | null {
  const result = git(['rev-parse', '--show-toplevel']);
  if (result.error !== undefined || result.status !== 0) return null;
  try {
    return realpathSync(result.stdout.trim()) === realpathSync(repoRoot) ? result.stdout.trim() : null;
  } catch {
    return null;
  }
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
        [tscBin, '-p', 'tsconfig.build.json', '--outDir', '.dist-check'],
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
