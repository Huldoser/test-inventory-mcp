import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as core from 'test-inventory';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CACHE_LIMIT,
  CheckedCache,
  DEFAULT_CACHE_TTL_MS,
  hasUncommittedChanges,
  resolveGitRef,
  resolveStagedTree,
  STAT_BATCH_SIZE,
  TtlLruCache,
  workspaceFingerprint,
} from '../src/cache.ts';
import { clearGitDiffCache } from '../src/git-diff.ts';
import { clearScanCache, scanWorkspaceProject } from '../src/project.ts';
import { call, connect } from './helpers.ts';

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
  clearScanCache();
  clearGitDiffCache();
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true });
});

describe('TtlLruCache and live workspace fingerprinting', () => {
  it('enforces bounded LRU eviction and 5-minute TTL expiration', () => {
    const cache = new TtlLruCache<string>(2, DEFAULT_CACHE_TTL_MS);
    expect(DEFAULT_CACHE_LIMIT).toBe(8);
    expect(DEFAULT_CACHE_TTL_MS).toBe(300_000);
    expect(cache.size).toBe(0);

    cache.set('orders', 'v1', 1_000);
    cache.set('quotes', 'v1', 1_000);
    expect(cache.size).toBe(2);

    // Touching "orders" makes "quotes" the oldest entry so inserting "margins" evicts "quotes".
    expect(cache.get('orders', 1_500)).toBe('v1');
    cache.set('margins', 'v1', 1_600);
    expect(cache.get('quotes', 1_600)).toBeUndefined();
    expect(cache.get('orders', 1_600)).toBe('v1');

    // Updating an existing key refreshes its value without growing past maxEntries.
    cache.set('orders', 'v2', 2_000);
    expect(cache.size).toBe(2);
    expect(cache.get('orders', 2_000)).toBe('v2');

    // Entry expires cleanly at or after expiresAt.
    expect(cache.get('margins', 1_600 + DEFAULT_CACHE_TTL_MS)).toBeUndefined();
    expect(cache.size).toBe(1);

    cache.clear();
    expect(cache.size).toBe(0);
  });

  it('reuses cached scans across pagination and chained tools with zero redundant scans, and invalidates on disk edits', async () => {
    const repo = makeTempDir('ti-mcp-cache-scan-');
    git(['init', '-b', 'main'], repo);
    mkdirSync(path.join(repo, 'tests'), { recursive: true });
    writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ devDependencies: { vitest: '3.0.0' } }));
    writeFileSync(
      path.join(repo, 'vitest.config.ts'),
      "export default { test: { include: ['tests/**/*.test.ts'] } };\n",
    );
    writeFileSync(
      path.join(repo, 'tests/orders.test.ts'),
      `import { expect, test } from 'vitest';
test('prices limit order on primary venue', () => { expect(100).toBe(100); });
test('cancels open limit order before fill', () => { expect('cancelled').toBe('cancelled'); });
test.skip('routes dark-pool midpoint order', () => { expect('routed').toBe('routed'); });
`,
    );
    git(['add', '-A'], repo);
    git(['commit', '-m', 'Initial order suite'], repo);

    const scanSpy = vi.spyOn(core, 'scanWorkspace');
    const diffSpy = vi.spyOn(core, 'diffWorkspaceGit');
    const connection = await connect({ root: repo, framework: null, patterns: [] });
    try {
      // 1. Chaining test_summary -> find_tests (page 1 -> page 2 -> page 3) -> get_tests -> scan_diagnostics -> get_run_commands
      await call(connection.client, 'test_summary');
      expect(scanSpy).toHaveBeenCalledTimes(1);

      const page1 = await call<{ tests: { id: string }[]; nextCursor: string }>(connection.client, 'find_tests', {
        limit: 1,
      });
      const page2 = await call<{ tests: { id: string }[]; nextCursor: string }>(connection.client, 'find_tests', {
        limit: 1,
        cursor: page1.nextCursor,
      });
      const page3 = await call<{ tests: { id: string }[]; nextCursor: null }>(connection.client, 'find_tests', {
        limit: 1,
        cursor: page2.nextCursor,
      });
      expect(page3.nextCursor).toBeNull();
      await call(connection.client, 'get_tests', { ids: [page1.tests[0]?.id] });
      await call(connection.client, 'scan_diagnostics');
      await call(connection.client, 'get_run_commands', { related: ['tests/orders.test.ts'] });

      // Zero redundant workspace scans across all 7 tool calls!
      expect(scanSpy).toHaveBeenCalledTimes(1);

      // 2. Editing a file on disk immediately changes the fingerprint and invalidates the cache.
      writeFileSync(
        path.join(repo, 'tests/orders.test.ts'),
        `import { expect, test } from 'vitest';
test.skip('prices limit order on primary venue', () => { expect(100).toBe(100); });
test.skip('cancels open limit order before fill', () => { expect('cancelled').toBe('cancelled'); });
test.skip('routes dark-pool midpoint order', () => { expect('routed').toBe('routed'); });
`,
      );
      const updated = await call<{ summary: { skipCount: number } }>(connection.client, 'test_summary');
      expect(updated.summary.skipCount).toBe(3);
      expect(scanSpy).toHaveBeenCalledTimes(2);

      // 3. Paginating diff_tests page 1 -> page 2 reuses the cached git diff with zero redundant /tmp materializations!
      const diffPage1 = await call<{ nextCursor: string; total: number }>(connection.client, 'diff_tests', {
        baseRef: 'HEAD',
        limit: 1,
      });
      expect(diffPage1.total).toBe(2);
      expect(diffSpy).toHaveBeenCalledTimes(1);
      // Notice scanWorkspaceProject inside diffWorkspaceGit also reused the working-tree scanCache hit!
      expect(scanSpy).toHaveBeenCalledTimes(2);

      const diffPage2 = await call<{ nextCursor: null }>(connection.client, 'diff_tests', {
        baseRef: 'HEAD',
        limit: 1,
        cursor: diffPage1.nextCursor,
      });
      expect(diffPage2.nextCursor).toBeNull();
      expect(diffSpy).toHaveBeenCalledTimes(1);

      // Also verify git diff cache hit when headRef is an explicit commit (includesWorkingTree === false).
      const headCommitPage1 = await call<{ total: number }>(connection.client, 'diff_tests', {
        baseRef: 'HEAD',
        headRef: 'HEAD',
      });
      expect(headCommitPage1.total).toBe(0);
      expect(diffSpy).toHaveBeenCalledTimes(2);

      const headCommitPage2 = await call<{ total: number; hint: string }>(connection.client, 'diff_tests', {
        baseRef: 'HEAD',
        headRef: 'HEAD',
      });
      expect(headCommitPage2.total).toBe(0);
      expect(headCommitPage2.hint).toContain('Uncommitted changes exist');
      expect(diffSpy).toHaveBeenCalledTimes(2);
    } finally {
      await connection.close();
    }
  });

  it('fingerprints unborn git repos, staged renames, deleted tracked files and non-git directories accurately', async () => {
    // 1. Unborn git repository (before initial commit) + untracked creation, edit, rename and deletion.
    const unborn = makeTempDir('ti-mcp-unborn-');
    git(['init', '-b', 'main'], unborn);
    const fpEmpty = await workspaceFingerprint(unborn);

    writeFileSync(
      path.join(unborn, 'orders.test.ts'),
      "import { test } from 'vitest';\ntest('places limit order', () => {});\n",
    );
    const fpUntracked = await workspaceFingerprint(unborn);
    expect(fpUntracked).not.toBe(fpEmpty);

    git(['add', 'orders.test.ts'], unborn);
    git(['commit', '-m', 'Initial order test'], unborn);
    const fpCommitted = await workspaceFingerprint(unborn);
    expect(fpCommitted).not.toBe(fpUntracked);

    // Staged rename
    git(['mv', 'orders.test.ts', 'limit-orders.test.ts'], unborn);
    const fpRenamed = await workspaceFingerprint(unborn);
    expect(fpRenamed).not.toBe(fpCommitted);
    git(['commit', '-m', 'Rename order test'], unborn);

    // Staged copy, in a repository set to show copies
    git(['config', 'status.renames', 'copies'], unborn);
    copyFileSync(path.join(unborn, 'limit-orders.test.ts'), path.join(unborn, 'stop-orders.test.ts'));
    git(['add', 'stop-orders.test.ts'], unborn);
    const fpCopied = await workspaceFingerprint(unborn);
    expect(fpCopied).not.toBe(fpRenamed);
    git(['commit', '-m', 'Copy stop order test'], unborn);

    // Gitignored framework tsconfig (.svelte-kit/tsconfig.json) and batching across > STAT_BATCH_SIZE dirty files
    writeFileSync(path.join(unborn, '.gitignore'), '.svelte-kit/\n');
    git(['add', '.gitignore'], unborn);
    git(['commit', '-m', 'Ignore .svelte-kit'], unborn);
    const fpBeforeSvelteConfig = await workspaceFingerprint(unborn);
    mkdirSync(path.join(unborn, '.svelte-kit'), { recursive: true });
    writeFileSync(
      path.join(unborn, '.svelte-kit/tsconfig.json'),
      JSON.stringify({ compilerOptions: { paths: { '$lib/*': ['../src/lib/*'] } } }),
    );
    const fpAfterSvelteConfig = await workspaceFingerprint(unborn);
    expect(fpAfterSvelteConfig).not.toBe(fpBeforeSvelteConfig);

    mkdirSync(path.join(unborn, 'tests/batch'), { recursive: true });
    for (let index = 0; index < STAT_BATCH_SIZE + 5; index++) {
      writeFileSync(
        path.join(unborn, `tests/batch/venue-${index}.test.ts`),
        `import { test } from 'vitest';\ntest('checks venue ${index} quote feed', () => {});\n`,
      );
    }
    const fpBatched = await workspaceFingerprint(unborn);
    expect(fpBatched).not.toBe(fpAfterSvelteConfig);

    // Unstaged deletion of tracked file
    unlinkSync(path.join(unborn, 'limit-orders.test.ts'));
    const fpDeleted = await workspaceFingerprint(unborn);
    expect(fpDeleted).not.toBe(fpBatched);

    // 2. Non-git directory with nested folders, installed packages and build output.
    const nonGit = makeTempDir('ti-mcp-fs-fp-');
    mkdirSync(path.join(nonGit, 'tests'), { recursive: true });
    mkdirSync(path.join(nonGit, 'node_modules/vitest'), { recursive: true });
    mkdirSync(path.join(nonGit, 'dist'), { recursive: true });
    writeFileSync(path.join(nonGit, 'node_modules/vitest/index.js'), 'export {};\n');
    writeFileSync(path.join(nonGit, 'dist/ticket.test.js'), "test('opens the ticket', () => {});\n");
    writeFileSync(path.join(nonGit, 'tests/z-quotes.test.ts'), "test('streams quotes', () => {});\n");
    writeFileSync(path.join(nonGit, 'tests/a-orders.test.ts'), "test('routes limit order', () => {});\n");
    writeFileSync(path.join(nonGit, 'tests/m-alerts.test.ts'), "test('triggers price alert', () => {});\n");

    const fsFp1 = await workspaceFingerprint(nonGit);
    expect(await workspaceFingerprint(nonGit)).toBe(fsFp1);
    // What is inside an installed package doesn't matter to a scan.
    writeFileSync(path.join(nonGit, 'node_modules/vitest/index.js'), 'export const changed = true;\n');
    expect(await workspaceFingerprint(nonGit)).toBe(fsFp1);

    // Editing a project file outside git changes the fingerprint immediately.
    writeFileSync(path.join(nonGit, 'tests/z-quotes.test.ts'), "test.skip('streams quotes', () => {});\n");
    const fsFp2 = await workspaceFingerprint(nonGit);
    expect(fsFp2).not.toBe(fsFp1);

    // Creating and deleting a file outside git changes the fingerprint immediately.
    writeFileSync(path.join(nonGit, 'tests/settlement.test.ts'), "test('settles T+1 trade', () => {});\n");
    const fsFp3 = await workspaceFingerprint(nonGit);
    expect(fsFp3).not.toBe(fsFp2);
    unlinkSync(path.join(nonGit, 'tests/settlement.test.ts'));
    expect(await workspaceFingerprint(nonGit)).not.toBe(fsFp3);

    // Also test cancellation inside non-git walkDirectory.
    const fsAborted = new AbortController();
    const walkReason = new Error('walk cancelled');
    fsAborted.abort(walkReason);
    await expect(workspaceFingerprint(nonGit, fsAborted.signal)).rejects.toBe(walkReason);

    expect(await resolveGitRef(nonGit, 'HEAD')).toBeNull();
    expect(await resolveStagedTree(nonGit)).toBeNull();
    expect(await hasUncommittedChanges(nonGit)).toBe(false);

    // 3. Cancellation signal aborts runGitOrNull when aborted mid-flight or beforehand.
    const preAborted = new AbortController();
    const reason = new Error('fingerprint cancelled');
    preAborted.abort(reason);
    await expect(workspaceFingerprint(unborn, preAborted.signal)).rejects.toBe(reason);

    const midFlight = new AbortController();
    const pending = resolveGitRef(unborn, 'HEAD', midFlight.signal);
    midFlight.abort(reason);
    await expect(pending).rejects.toThrow();
  });
});

describe('a cached scan after an edit', () => {
  /** Writes files, given by their path from `root`. */
  function write(root: string, files: Record<string, string>): void {
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), content);
    }
  }

  const manifest = JSON.stringify({ devDependencies: { vitest: '3.0.0' } });
  const order = (test: string) =>
    `import { expect, test } from 'vitest';\n${test}('fills limit order', () => { expect(fill).toBe(1); });\n`;

  function repository(files: Record<string, string>): string {
    const repo = makeTempDir('ti-mcp-stale-');
    git(['init', '-b', 'main'], repo);
    write(repo, files);
    git(['add', '-A'], repo);
    git(['commit', '-m', 'Order tests'], repo);
    return repo;
  }

  async function skipped(root: string, directory?: string): Promise<number> {
    const config = { root, framework: 'vitest' as const, patterns: ['**/*.test.ts'] };
    return (await scanWorkspaceProject(config, { directory })).summary.skipCount;
  }

  /** Each makes a project and returns its root, the scanned folder, and the folder of `orders.test.ts` to edit. */
  const places: [string, () => { root: string; directory?: string; tests: string }][] = [
    [
      'in a folder git ignores',
      () => {
        const root = repository({ 'package.json': manifest, '.gitignore': 'generated/\n' });
        return { root, tests: path.join(root, 'generated/desk') };
      },
    ],
    [
      'that git ignores by its name',
      () => {
        const root = repository({ 'package.json': manifest, '.gitignore': 'orders.test.ts\n' });
        return { root, tests: path.join(root, 'tests') };
      },
    ],
    [
      'in an ignored folder of the scanned package',
      () => {
        const root = repository({ 'packages/web/package.json': manifest, '.gitignore': 'dist\n' });
        return { root, directory: 'packages/web', tests: path.join(root, 'packages/web/dist') };
      },
    ],
    [
      'of a project in a folder that the repository around it ignores',
      () => {
        const root = path.join(repository({ '.gitignore': 'desks/\n' }), 'desks/equities');
        return { root, tests: path.join(root, 'tests') };
      },
    ],
    [
      'in a repository inside this one',
      () => {
        const root = repository({ 'package.json': manifest });
        write(root, { 'vendor/pricing/package.json': manifest });
        git(['init', '-b', 'main'], path.join(root, 'vendor/pricing'));
        return { root, tests: path.join(root, 'vendor/pricing/tests') };
      },
    ],
    [
      'in the build folder of a project without git',
      () => {
        const root = makeTempDir('ti-mcp-stale-plain-');
        return { root, tests: path.join(root, 'build') };
      },
    ],
  ];

  it.each(places)('has the edit of a test file %s, and a file added next to it', async (_place, make) => {
    const { root, directory, tests } = make();
    write(tests, { 'orders.test.ts': order('test') });
    expect(await skipped(root, directory)).toBe(0);
    write(tests, { 'orders.test.ts': order('test.skip') });
    expect(await skipped(root, directory)).toBe(1);
    write(tests, { 'more/orders.test.ts': order('test.skip') });
    expect(await skipped(root, directory)).toBe(2);
  });

  it('has an edit that keeps the size and the modification time of the file', async () => {
    const root = makeTempDir('ti-mcp-stale-times-');
    const file = path.join(root, 'orders.test.ts');
    writeFileSync(file, order('test.only'));
    expect(await skipped(root)).toBe(0);
    const { atime, mtime, size } = statSync(file);
    writeFileSync(file, order('test.skip'));
    utimesSync(file, atime, mtime);
    expect(statSync(file).size).toBe(size);
    expect(await skipped(root)).toBe(1);
  });

  it('has an edit that git was told not to report', async () => {
    const root = repository({ 'package.json': manifest, 'tests/orders.test.ts': order('test') });
    git(['update-index', '--assume-unchanged', 'tests/orders.test.ts'], root);
    expect(await skipped(root)).toBe(0);
    write(root, { 'tests/orders.test.ts': order('test.skip') });
    expect(await skipped(root)).toBe(1);
  });

  it('has the edit of a helper outside the scanned folder', async () => {
    const root = makeTempDir('ti-mcp-stale-helper-');
    write(root, {
      'shared/fees.ts': 'export const makerFee = () => 0.001;\n',
      'web/fees.test.ts': `import { expect, test } from 'vitest';
import { makerFee } from '../shared/fees.ts';
test('charges the maker fee', () => { expect(makerFee()).toBe(0.001); });
`,
    });
    const hash = async () => {
      const config = { root, framework: 'vitest' as const, patterns: ['*.test.ts'] };
      return (await scanWorkspaceProject(config, { directory: 'web' })).inventories[0]?.tests[0]?.dependencyHash;
    };
    const first = await hash();
    write(root, { 'shared/fees.ts': 'export const makerFee = () => 0.002;\n' });
    expect(await hash()).not.toBe(first);
  });

  it('has the runner version that was installed after the first scan', async () => {
    const root = repository({
      'package.json': manifest,
      '.gitignore': 'node_modules\n',
      'tests/orders.test.ts': order('test'),
    });
    const version = async () =>
      (await scanWorkspaceProject({ root, framework: 'vitest', patterns: ['**/*.test.ts'] }, {})).inventories[0]
        ?.frameworkVersion;
    expect(await version()).toBe('3.0.0');
    write(root, { 'node_modules/vitest/package.json': JSON.stringify({ name: 'vitest', version: '3.2.4' }) });
    expect(await version()).toBe('3.2.4');
  });

  it('is refused once a scanned file is replaced by a link out of the project', async () => {
    const work = makeTempDir('ti-mcp-stale-link-');
    const root = path.join(work, 'desk');
    write(work, { 'vault/orders.test.ts': order('test'), 'desk/tests/orders.test.ts': order('test') });
    expect(await skipped(root)).toBe(0);
    renameSync(path.join(root, 'tests'), path.join(work, 'old-tests'));
    symlinkSync(path.join(work, 'vault'), path.join(root, 'tests'), 'junction');
    await expect(skipped(root)).rejects.toThrow('outside the project');
  });

  it('looks at every file when git cannot read its index', async () => {
    const root = repository({ 'package.json': manifest, 'tests/orders.test.ts': order('test') });
    writeFileSync(path.join(root, '.git/index'), 'not an index');
    expect(await skipped(root)).toBe(0);
    write(root, { 'tests/orders.test.ts': order('test.skip') });
    expect(await skipped(root)).toBe(1);
  });

  it('is reused after an edit in a repository outside the scanned folder that no test imports', async () => {
    const root = repository({ 'web/package.json': manifest, 'web/orders.test.ts': order('test') });
    write(root, { 'vendor/pricing/README.md': 'Pricing models' });
    git(['init', '-b', 'main'], path.join(root, 'vendor/pricing'));
    const first = await workspaceFingerprint(path.join(root, 'web'));
    write(root, { 'vendor/pricing/README.md': 'Pricing models and their inputs' });
    expect(await workspaceFingerprint(path.join(root, 'web'))).toBe(first);
  });

  it('is not reused for a folder that is gone by now', async () => {
    const root = makeTempDir('ti-mcp-stale-gone-');
    const before = await workspaceFingerprint(root);
    rmSync(root, { recursive: true });
    expect(await workspaceFingerprint(root)).not.toBe(before);
  });

  it('does not keep an answer when a file it was read from changed meanwhile', async () => {
    const root = makeTempDir('ti-mcp-stale-meanwhile-');
    const file = path.join(root, 'orders.test.ts');
    const cache = new CheckedCache<string>();
    const startedAt = Date.now() - 1_000;
    writeFileSync(file, order('test'));
    await cache.set('orders', 'read before the edit', [file], startedAt);
    expect(await cache.get('orders')).toBeUndefined();
    await cache.set('orders', 'read after the edit', [file], Date.now() + 1_000);
    expect(await cache.get('orders')).toBe('read after the edit');
  });
});
