import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { InventoryDiff } from 'test-inventory';
import { diffGit } from '../src/git-diff.ts';
import { call, callError, connect } from './helpers.ts';

const tempDirs: string[] = [];

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test Inventory',
  GIT_AUTHOR_EMAIL: 'tests@test-inventory.example',
  GIT_COMMITTER_NAME: 'Test Inventory',
  GIT_COMMITTER_EMAIL: 'tests@test-inventory.example',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
  GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
};

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8' }).trim();
}

function makeTempDir(prefix: string): string {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true });
});

interface DiffGitAnswer extends Omit<InventoryDiff, 'clones'> {
  baseCommit: string;
  headCommit: string | null;
  total: number;
  nextCursor: string | null;
  hint: string | null;
}

describe('diff_git, testPackages and assertionHelpers', () => {
  it('compares a git ref against the working tree and another git ref, catching newly skipped, removed and weakened assertions', async () => {
    const repo = makeTempDir('ti-mcp-git-');
    git(['init', '-b', 'main'], repo);
    mkdirSync(path.join(repo, 'tests'), { recursive: true });
    writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ devDependencies: { vitest: '3.0.0' } }));
    writeFileSync(
      path.join(repo, 'tests/orders.test.ts'),
      `import { expect, test } from 'vitest';
test('prices limit order', () => { expect(price).toBe(100); });
test('cancels open order', () => { expect(status).toBe('cancelled'); });
test('routes market order', () => { expect(route).toBe('primary'); });
`,
    );
    // Include a symlink to verify symlinks in commits are skipped cleanly.
    symlinkSync('package.json', path.join(repo, 'pkg-link.json'));
    git(['add', '-A'], repo);
    git(['commit', '-m', 'Initial tests'], repo);
    const baseSha = git(['rev-parse', 'HEAD'], repo);

    // Working tree weakens one assertion, skips one, and removes one.
    writeFileSync(
      path.join(repo, 'tests/orders.test.ts'),
      `import { expect, test } from 'vitest';
test('prices limit order', () => { expect(price).toBeDefined(); });
test.skip('cancels open order', () => { expect(status).toBe('cancelled'); });
`,
    );

    const connection = await connect({ root: repo, framework: 'vitest', patterns: ['tests/**/*.test.ts'] });
    try {
      const workingDiff = await call<DiffGitAnswer>(connection.client, 'diff_git', { baseRef: 'HEAD' });
      expect(workingDiff.baseCommit).toBe(baseSha);
      expect(workingDiff.headCommit).toBeNull();
      expect(workingDiff.summary.assertionsWeakened).toBe(1);
      expect(workingDiff.summary.newlySkipped).toBe(1);
      expect(workingDiff.summary.removed).toBe(1);
      expect(workingDiff.total).toBe(3);
      expect(workingDiff.hint).toBeNull();

      // Commit the head changes and compare two explicit refs.
      git(['add', '-A'], repo);
      git(['commit', '-m', 'Weaken and skip tests'], repo);
      const headSha = git(['rev-parse', 'HEAD'], repo);

      const refDiff = await call<DiffGitAnswer>(connection.client, 'diff_git', {
        baseRef: baseSha,
        headRef: headSha,
        limit: 1,
      });
      expect(refDiff.baseCommit).toBe(baseSha);
      expect(refDiff.headCommit).toBe(headSha);
      expect(refDiff.changes).toHaveLength(1);
      expect(refDiff.nextCursor).not.toBeNull();

      // Zero changes returns empty page and hint.
      const unchanged = await call<DiffGitAnswer>(connection.client, 'diff_git', { baseRef: 'HEAD' });
      expect(unchanged.total).toBe(0);
      expect(unchanged.hint).toContain('No test changes');
    } finally {
      await connection.close();
    }
  });

  it('supports subdirectory server roots, empty trees, testPackages and error handling', async () => {
    const repo = makeTempDir('ti-mcp-sub-');
    git(['init', '-b', 'main'], repo);
    mkdirSync(path.join(repo, 'packages/web/tests'), { recursive: true });
    writeFileSync(path.join(repo, 'README.md'), 'root file\n');
    git(['add', '-A'], repo);
    git(['commit', '-m', 'Empty web package'], repo);
    const emptySha = git(['rev-parse', 'HEAD'], repo);

    writeFileSync(
      path.join(repo, 'packages/web/tests/quotes.spec.ts'),
      `import { test, expect } from '@nuxt/test-utils/playwright';
test('streams live quotes', async () => { expect(1).toBe(1); });
test('confirms order fill', async ({ ordersPage }) => { assertOrderFilled(order); await ordersPage.expectFilled(); });
`,
    );
    git(['add', '-A'], repo);
    git(['commit', '-m', 'Add playwright wrapper test'], repo);

    const subRoot = path.join(repo, 'packages/web');
    const connection = await connect({ root: subRoot, framework: 'playwright', patterns: ['tests/**/*.spec.ts'] });
    try {
      const diff = await call<DiffGitAnswer>(connection.client, 'diff_git', {
        baseRef: emptySha,
        testPackages: ['@nuxt/test-utils/playwright'],
        assertionHelpers: ['assertOrderFilled', '*.expectFilled'],
      });
      expect(diff.summary.added).toBe(2);
      const quotesChange = diff.changes.find((change) => change.after?.fullName === 'streams live quotes');
      const fillChange = diff.changes.find((change) => change.after?.fullName === 'confirms order fill');
      expect(quotesChange?.after?.vacuousAssertionCount).toBe(1);
      expect(fillChange?.after?.assertionCount).toBe(2);
      expect(fillChange?.after?.hasAssertionCall).toBe(true);

      const found = await call<{ tests: { assertionCount: number; hasAssertionCall: boolean | null }[] }>(
        connection.client,
        'find_tests',
        {
          grep: 'confirms order fill',
          fields: ['assertionCount', 'hasAssertionCall'],
          testPackages: ['@nuxt/test-utils/playwright'],
          assertionHelpers: ['assertOrderFilled', '*.expectFilled'],
        },
      );
      expect(found.tests).toEqual([expect.objectContaining({ assertionCount: 2, hasAssertionCall: true })]);

      const badRef = await callError(connection.client, 'diff_git', { baseRef: '--upload-pack=bad' });
      expect(badRef).toContain('`baseRef` must be a git branch, tag or commit SHA.');

      const missingRef = await callError(connection.client, 'diff_git', { baseRef: 'refs/heads/does-not-exist' });
      expect(missingRef).toContain('Could not resolve git ref');
    } finally {
      await connection.close();
    }

    // Non-git directory gives a clear error.
    const nonGit = makeTempDir('ti-mcp-nogit-');
    const nonGitConn = await connect({ root: nonGit, framework: 'vitest', patterns: ['**/*.test.ts'] });
    try {
      const message = await callError(nonGitConn.client, 'diff_git', { baseRef: 'HEAD' });
      expect(message).toContain('not inside a git repository');
    } finally {
      await nonGitConn.close();
    }

    // Aborted signal propagates immediately.
    const controller = new AbortController();
    controller.abort(new Error('cancelled by client'));
    await expect(
      diffGit({ root: repo, framework: 'vitest', patterns: [] }, 'HEAD', undefined, {}, controller.signal),
    ).rejects.toThrow('cancelled by client');
  });
});
