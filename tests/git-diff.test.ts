import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as core from 'test-inventory';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Framework, InventoryDiff } from 'test-inventory';
import { diffWorkspaceGit } from '../src/git-diff.ts';
import type { StampedTestChange } from '../src/server.ts';
import { call, callError, connect } from './helpers.ts';

vi.mock('test-inventory', { spy: true });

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
  vi.restoreAllMocks();
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true });
});

interface DiffTestsAnswer {
  frameworks: Framework[];
  baseCommit: string | null;
  headCommit: string | null;
  includesWorkingTree: boolean;
  beforeToolVersion: string;
  afterToolVersion: string;
  hashesComparable: boolean;
  summary: InventoryDiff['summary'];
  runners: { framework: Framework; summary: InventoryDiff['summary']; changeCount: number; warnings: string[] }[];
  warnings: string[];
  changes: StampedTestChange[];
  total: number;
  nextCursor: string | null;
  hint: string | null;
}

describe('diff_tests git mode, WORKTREE, dirty hints and symlink containment', { timeout: 15_000 }, () => {
  it('compares baseRef against omitted headRef, WORKTREE and explicit headRef, and warns when uncommitted edits are excluded', async () => {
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
    // Include an in-root symlink to verify symlinks in commits are skipped cleanly.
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
      const workingDiff = await call<DiffTestsAnswer>(connection.client, 'diff_tests', { baseRef: 'HEAD' });
      expect(workingDiff.baseCommit).toBe(baseSha);
      expect(workingDiff.headCommit).toBeNull();
      expect(workingDiff.includesWorkingTree).toBe(true);
      expect(workingDiff.summary.assertionsWeakened).toBe(1);
      expect(workingDiff.summary.newlySkipped).toBe(1);
      expect(workingDiff.summary.removed).toBe(1);
      expect(workingDiff.total).toBe(3);
      expect(workingDiff.changes.every((change) => change.framework === 'vitest')).toBe(true);
      expect(workingDiff.hint).toBeNull();

      // Passing headRef: "WORKTREE" explicitly behaves identically to omitting headRef.
      const explicitWorktree = await call<DiffTestsAnswer>(connection.client, 'diff_tests', {
        baseRef: 'HEAD',
        headRef: 'WORKTREE',
      });
      expect(explicitWorktree).toEqual(workingDiff);

      // Passing headRef: "HEAD" while uncommitted changes exist sets includesWorkingTree: false and warns in hint.
      const dirtyHeadOnly = await call<DiffTestsAnswer>(connection.client, 'diff_tests', {
        baseRef: 'HEAD',
        headRef: 'HEAD',
      });
      expect(dirtyHeadOnly.includesWorkingTree).toBe(false);
      expect(dirtyHeadOnly.headCommit).toBe(baseSha);
      expect(dirtyHeadOnly.total).toBe(0);
      expect(dirtyHeadOnly.hint).toContain('Uncommitted changes exist in the working tree');
      expect(dirtyHeadOnly.hint).toContain('WORKTREE');

      // Commit the head changes and compare two explicit refs on a clean working tree.
      git(['add', '-A'], repo);
      git(['commit', '-m', 'Weaken and skip tests'], repo);
      const headSha = git(['rev-parse', 'HEAD'], repo);

      const refDiff = await call<DiffTestsAnswer>(connection.client, 'diff_tests', {
        baseRef: baseSha,
        headRef: headSha,
        limit: 1,
      });
      expect(refDiff.baseCommit).toBe(baseSha);
      expect(refDiff.headCommit).toBe(headSha);
      expect(refDiff.includesWorkingTree).toBe(false);
      expect(refDiff.changes).toHaveLength(1);
      expect(refDiff.nextCursor).not.toBeNull();
      expect(refDiff.hint).not.toContain('Uncommitted changes');

      // Zero changes returns empty page and hint.
      const unchanged = await call<DiffTestsAnswer>(connection.client, 'diff_tests', { baseRef: 'HEAD' });
      expect(unchanged.total).toBe(0);
      expect(unchanged.hint).toContain('No test changes');
    } finally {
      await connection.close();
    }
  });

  it('rejects working-tree git diffs when an unchanged test or config reaches outside the project root via symlink', async () => {
    const work = makeTempDir('ti-mcp-symlink-gap-');
    const outside = path.join(work, 'outside-vault');
    const repo = path.join(work, 'trading-desk');
    mkdirSync(outside, { recursive: true });
    mkdirSync(path.join(repo, 'tests'), { recursive: true });
    mkdirSync(path.join(repo, 'support'), { recursive: true });

    // Outside helper with identical exported symbol so the unchanged test produces zero diff changes.
    writeFileSync(path.join(outside, 'margin-rates.ts'), 'export const maintenanceMargin = () => 0.25;\n');

    git(['init', '-b', 'main'], repo);
    writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ devDependencies: { vitest: '3.0.0' } }));
    writeFileSync(
      path.join(repo, 'vitest.config.ts'),
      "export default { test: { include: ['tests/**/*.test.ts'] } };\n",
    );
    writeFileSync(path.join(repo, 'support/margin-rates.ts'), 'export const maintenanceMargin = () => 0.25;\n');
    writeFileSync(
      path.join(repo, 'tests/unchanged-margin.test.ts'),
      `import { expect, test } from 'vitest';
import { maintenanceMargin } from '../support/margin-rates.ts';
test('enforces maintenance margin ratio', () => { expect(maintenanceMargin()).toBe(0.25); });
`,
    );
    writeFileSync(
      path.join(repo, 'tests/changed-orders.test.ts'),
      `import { expect, test } from 'vitest';
test('fills limit order at venue midpoint', () => { expect(100.5).toBe(100.5); });
`,
    );
    git(['add', '-A'], repo);
    git(['commit', '-m', 'Initial margin and order tests'], repo);

    // Replace support/margin-rates.ts (imported ONLY by unchanged-margin.test.ts) with an out-of-root symlink!
    unlinkSync(path.join(repo, 'support/margin-rates.ts'));
    symlinkSync(path.join(outside, 'margin-rates.ts'), path.join(repo, 'support/margin-rates.ts'), 'file');

    const connection = await connect({ root: repo, framework: null, patterns: [] });
    try {
      const omittedMsg = await callError(connection.client, 'diff_tests', { baseRef: 'HEAD' });
      expect(omittedMsg).toContain('outside the project');

      const worktreeMsg = await callError(connection.client, 'diff_tests', {
        baseRef: 'HEAD',
        headRef: 'WORKTREE',
      });
      expect(worktreeMsg).toContain('outside the project');
    } finally {
      await connection.close();
    }
  });

  it('supports subdirectory server roots, empty trees, testPackages, assertionHelpers and error handling', async () => {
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
      const diff = await call<DiffTestsAnswer>(connection.client, 'diff_tests', {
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

      const badRef = await callError(connection.client, 'diff_tests', { baseRef: '--upload-pack=bad' });
      expect(badRef).toContain('`baseRef` must be a git branch, tag or commit SHA.');

      const missingRef = await callError(connection.client, 'diff_tests', { baseRef: 'refs/heads/does-not-exist' });
      expect(missingRef).toContain('Could not resolve git ref');
    } finally {
      await connection.close();
    }

    // Non-git directory gives a clear error pointing to before and after on diff_tests.
    const nonGit = makeTempDir('ti-mcp-nogit-');
    const nonGitConn = await connect({ root: nonGit, framework: 'vitest', patterns: ['**/*.test.ts'] });
    try {
      const message = await callError(nonGitConn.client, 'diff_tests', { baseRef: 'HEAD' });
      expect(message).toContain('not inside a git repository');
      expect(message).toContain('diff_tests');
    } finally {
      await nonGitConn.close();
    }

    // Aborted signal propagates immediately (both before start and during coreDiffWorkspaceGit).
    const controller = new AbortController();
    controller.abort(new Error('cancelled by client'));
    await expect(
      diffWorkspaceGit({ root: repo, framework: 'vitest', patterns: [] }, 'HEAD', undefined, {}, controller.signal),
    ).rejects.toThrow('cancelled by client');

    const midController = new AbortController();
    const midReason = new Error('cancelled during core git diff');
    vi.spyOn(core, 'diffWorkspaceGit').mockImplementationOnce(() => {
      midController.abort(midReason);
      return Promise.reject(midReason);
    });
    await expect(
      diffWorkspaceGit({ root: repo, framework: 'vitest', patterns: [] }, 'HEAD', undefined, {}, midController.signal),
    ).rejects.toBe(midReason);
  });

  it('diffs multi-runner workspaces via diff_tests across Playwright and Vitest, and handles empty git repos', async () => {
    const repo = makeTempDir('ti-mcp-ws-git-');
    git(['init', '-b', 'main'], repo);
    mkdirSync(path.join(repo, 'tests'), { recursive: true });
    mkdirSync(path.join(repo, 'e2e'), { recursive: true });
    writeFileSync(
      path.join(repo, 'package.json'),
      JSON.stringify({ devDependencies: { vitest: '3.0.0', '@playwright/test': '1.65.0' } }),
    );
    writeFileSync(
      path.join(repo, 'vitest.config.ts'),
      "export default { test: { include: ['tests/**/*.test.ts'] } };\n",
    );
    writeFileSync(path.join(repo, 'playwright.config.ts'), "export default { testDir: './e2e' };\n");
    writeFileSync(
      path.join(repo, 'tests/orders.test.ts'),
      "import { expect, test } from 'vitest';\ntest('prices limit order', () => { expect(price).toBe(100); });\ntest('cancels open order', () => { expect(status).toBe('cancelled'); });\n",
    );
    writeFileSync(
      path.join(repo, 'e2e/ticket.spec.ts'),
      "import { expect, test } from '@playwright/test';\ntest('submits order ticket', async ({ page }) => { await expect(page).toHaveTitle('Orders'); });\n",
    );
    git(['add', '-A'], repo);
    git(['commit', '-m', 'Base multi-runner suite'], repo);
    const baseSha = git(['rev-parse', 'HEAD'], repo);

    writeFileSync(
      path.join(repo, 'tests/orders.test.ts'),
      "import { expect, test } from 'vitest';\ntest.skip('prices limit order', () => { expect(price).toBe(100); });\n",
    );
    writeFileSync(
      path.join(repo, 'e2e/ticket.spec.ts'),
      "import { expect, test } from '@playwright/test';\ntest('submits order ticket', async ({ page }) => { await expect(page).toHaveTitle('Orders'); });\ntest('cancels order ticket', async ({ page }) => { await expect(page).toHaveTitle('Orders'); });\n",
    );

    const connection = await connect({ root: repo, framework: null, patterns: [] });
    try {
      const working = await call<DiffTestsAnswer>(connection.client, 'diff_tests', { baseRef: 'HEAD' });
      expect(working.baseCommit).toBe(baseSha);
      expect(working.headCommit).toBeNull();
      expect(working.includesWorkingTree).toBe(true);
      expect(working.frameworks).toEqual(['playwright', 'vitest']);
      expect(working.summary.added).toBe(1);
      expect(working.summary.removed).toBe(1);
      expect(working.summary.newlySkipped).toBe(1);
      expect(working.runners.map((runner) => [runner.framework, runner.changeCount])).toEqual([
        ['playwright', 2],
        ['vitest', 2],
      ]);
      expect(working.total).toBe(4);
    } finally {
      await connection.close();
    }

    // Empty git repo with no runners detected gives a clear hint.
    const emptyRepo = makeTempDir('ti-mcp-ws-empty-');
    git(['init', '-b', 'main'], emptyRepo);
    writeFileSync(path.join(emptyRepo, 'README.md'), '# Trading notes\n');
    git(['add', '-A'], emptyRepo);
    git(['commit', '-m', 'Init'], emptyRepo);
    const emptyConn = await connect({ root: emptyRepo, framework: null, patterns: [] });
    try {
      const empty = await call<DiffTestsAnswer>(emptyConn.client, 'diff_tests', { baseRef: 'HEAD' });
      expect(empty.frameworks).toEqual([]);
      expect(empty.hint).toContain('No supported test runner');
    } finally {
      await emptyConn.close();
    }
  });
});
