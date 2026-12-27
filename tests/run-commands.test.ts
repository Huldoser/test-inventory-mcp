import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { detectPackageManager } from '../src/project.ts';
import type { StampedRunCommand } from '../src/server.ts';
import { call, callError, connect, unconfigured, type Connection } from './helpers.ts';

interface Page {
  frameworks: string[];
  total: number;
  nextCursor: string | null;
  commands: StampedRunCommand[];
  hint: string | null;
}

let connection: Connection;
beforeEach(async () => {
  connection = await connect(unconfigured);
});
afterEach(() => connection.close());

const scan = { directory: 'trading-web', framework: 'playwright' };

it('maps a server-root change to files, projects and a command stamped with framework', async () => {
  expect(
    await call(connection.client, 'get_run_commands', {
      ...scan,
      related: ['trading-web/tests/login.spec.ts'],
    }),
  ).toEqual({
    frameworks: ['playwright'],
    total: 1,
    nextCursor: null,
    scanErrors: 0,
    hint: null,
    commands: [
      {
        framework: 'playwright',
        config: 'playwright.config.ts',
        projects: ['chromium', 'mobile-smoke', 'webkit'],
        files: ['tests/login.spec.ts'],
        command:
          'npx playwright test tests/login.spec.ts --config playwright.config.ts --project chromium mobile-smoke webkit',
        caveat: null,
      },
    ],
  });
});

it('builds runner commands across multiple workspace runners and supports project and tag filters', async () => {
  const workspaceCommands = await call<Page>(connection.client, 'get_run_commands', {
    related: ['trading-web/tests/login.spec.ts', 'order-service/src/risk/daily-loss-limit.ts'],
  });
  expect(workspaceCommands.frameworks).toEqual(['playwright', 'vitest', 'jest']);
  expect(workspaceCommands.commands.map((item) => item.framework)).toEqual(['playwright', 'vitest']);

  const narrowed = await call<Page>(connection.client, 'get_run_commands', {
    ...scan,
    projects: ['mobile-smoke'],
    related: ['trading-web/tests/login.spec.ts'],
  });
  expect(narrowed.commands[0]?.projects).toEqual(['mobile-smoke']);
  expect(narrowed.commands[0]?.command).toContain('--project mobile-smoke');

  const noFilterMatch = await call<Page>(connection.client, 'get_run_commands', {
    ...scan,
    tags: ['@nonexistent-desk-tag'],
  });
  expect(noFilterMatch.commands).toEqual([]);
  expect(noFilterMatch.hint).toBe('No test command matches the filters.');
});

it('returns an empty page and a hint when no test depends on a changed path', async () => {
  expect(
    await call(connection.client, 'get_run_commands', { ...scan, related: ['docs/market-hours.md'] }),
  ).toMatchObject({ commands: [], total: 0, nextCursor: null, hint: 'No test command matches the changed files.' });
});

it('rejects changes outside the project and rejects an empty related list', async () => {
  expect(await callError(connection.client, 'get_run_commands', { ...scan, related: ['../elsewhere.ts'] })).toContain(
    'outside the project',
  );
  expect(await callError(connection.client, 'get_run_commands', { ...scan, related: [] })).toContain('related');
});

it('pages distinct runner configs when the same change affects both packages', async () => {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'test-inventory-trading-')));
  try {
    const packages = ['options', 'stocks'];
    const related = packages.map((name) => name + '/quotes.test.ts');
    for (const folder of packages) {
      mkdirSync(path.join(root, folder));
      writeFileSync(
        path.join(root, folder, 'vitest.config.ts'),
        'export default { test: { include: ["*.test.ts"] } };',
      );
      writeFileSync(
        path.join(root, folder, 'quotes.test.ts'),
        "import { test } from 'vitest'; test('refreshes the opening quote', () => {});",
      );
    }
    const session = await connect({ root, framework: 'vitest', patterns: ['**/*.test.ts'] });
    try {
      const args = { related, limit: 1 };
      const first = await call<Page>(session.client, 'get_run_commands', args);
      expect(first.total).toBe(2);
      expect(first.nextCursor).toEqual(expect.any(String));
      const last = await call<Page>(session.client, 'get_run_commands', { ...args, cursor: first.nextCursor });
      expect(last.nextCursor).toBeNull();
      expect(
        [...first.commands, ...last.commands].map(({ framework, config, files }) => ({ framework, config, files })),
      ).toEqual(
        packages.map((name) => ({
          framework: 'vitest',
          config: name + '/vitest.config.ts',
          files: [name + '/quotes.test.ts'],
        })),
      );
    } finally {
      await session.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('detects packageManager from lockfiles up to project root, formats explicit package managers, and filters by quality and strictRelated', async () => {
  const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'test-inventory-pm-')));
  try {
    // Parent folder outside projectRoot has yarn.lock, which detectPackageManager must NEVER cross into!
    writeFileSync(path.join(work, 'yarn.lock'), '# outside lockfile\n');
    const root = path.join(work, 'desk-monorepo');
    const pkgDir = path.join(root, 'packages/execution');
    mkdirSync(path.join(pkgDir, 'tests'), { recursive: true });
    mkdirSync(path.join(pkgDir, 'src'), { recursive: true });
    writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ devDependencies: { vitest: '3.0.0' } }));
    writeFileSync(
      path.join(pkgDir, 'vitest.config.ts'),
      'export default { test: { include: ["tests/**/*.test.ts"] } };',
    );
    writeFileSync(path.join(pkgDir, 'src/router.ts'), 'export const routeOrder = () => "NYSE";\n');
    writeFileSync(
      path.join(pkgDir, 'tests/router.test.ts'),
      `import { expect, test } from 'vitest';
import { routeOrder } from '../src/router.ts';
test('routes limit order to NYSE', () => { expect(routeOrder()).toBe('NYSE'); });
test('always passes vacuousvenue check', () => { expect(1).toBe(1); });
`,
    );
    // Unfollowed dynamic import test in another file to test strictRelated on get_run_commands and test_summary.
    writeFileSync(
      path.join(pkgDir, 'tests/dynamic-feed.test.ts'),
      `import { expect, test } from 'vitest';
const modPath = process.env.FEED_MODULE ?? '../src/feed.ts';
test('loads dynamic quote feed adapter', async () => {
  const feed = await import(modPath);
  expect(feed).toBeDefined();
});
`,
    );

    // Without lockfiles inside root, auto falls back to npm (ignoring work/yarn.lock above root).
    expect(detectPackageManager(root, pkgDir)).toBe('npm');

    // Monorepo root pnpm-lock.yaml is found when scanning packages/execution.
    writeFileSync(path.join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    expect(detectPackageManager(root, pkgDir)).toBe('pnpm');

    // Package-local lockfiles take precedence while walking up.
    writeFileSync(path.join(pkgDir, 'bun.lock'), '{}');
    expect(detectPackageManager(root, pkgDir)).toBe('bun');
    unlinkSync(path.join(pkgDir, 'bun.lock'));
    writeFileSync(path.join(pkgDir, 'yarn.lock'), '# yarn\n');
    expect(detectPackageManager(root, pkgDir)).toBe('yarn');
    unlinkSync(path.join(pkgDir, 'yarn.lock'));

    const session = await connect({ root, framework: null, patterns: [] });
    try {
      // Auto-detects pnpm from root/pnpm-lock.yaml when scanning directory: "packages/execution".
      const autoCmds = await call<Page>(session.client, 'get_run_commands', {
        directory: 'packages/execution',
        vacuous: true,
      });
      expect(autoCmds.commands).toHaveLength(1);
      expect(autoCmds.commands[0]?.files).toEqual(['tests/router.test.ts']);
      expect(autoCmds.commands[0]?.command).toMatch(/^pnpm exec vitest run /);

      // Explicit packageManager overrides lockfile auto-detection.
      const bunCmds = await call<Page>(session.client, 'get_run_commands', {
        directory: 'packages/execution',
        packageManager: 'bun',
        vacuous: true,
      });
      expect(bunCmds.commands[0]?.command).toMatch(/^bunx vitest run /);

      // Without strictRelated, related includes dynamic-feed.test.ts (hasUnfollowedDependencies).
      const nonStrict = await call<Page>(session.client, 'get_run_commands', {
        directory: 'packages/execution',
        related: ['packages/execution/src/router.ts'],
      });
      expect(nonStrict.commands[0]?.files).toEqual(['tests/dynamic-feed.test.ts', 'tests/router.test.ts']);

      // With strictRelated: true, only tests directly depending on src/router.ts remain in both get_run_commands and test_summary!
      const strict = await call<Page>(session.client, 'get_run_commands', {
        directory: 'packages/execution',
        related: ['packages/execution/src/router.ts'],
        strictRelated: true,
      });
      expect(strict.commands[0]?.files).toEqual(['tests/router.test.ts']);

      const summaryStrict = await call<{ commands: StampedRunCommand[] }>(session.client, 'test_summary', {
        directory: 'packages/execution',
        related: ['packages/execution/src/router.ts'],
        strictRelated: true,
        packageManager: 'yarn',
      });
      expect(summaryStrict.commands[0]?.files).toEqual(['tests/router.test.ts']);
      expect(summaryStrict.commands[0]?.command).toMatch(/^yarn vitest run /);
    } finally {
      await session.close();
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
