import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  filterInventory,
  scan,
  type ConfigRecord,
  type Diagnostic,
  type Framework,
  type Summary,
  type TestRecord,
} from 'test-inventory';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditWaitFindings,
  INSTRUCTIONS,
  type AuditFindingsMap,
  type StampedDiagnostic,
  type StampedTestRecord,
} from '../src/server.ts';
import type { AuditCategory } from '../src/schema.ts';
import { call, callError, connect, tradingWeb, type Connection, type Era } from './helpers.ts';

interface FoundTests {
  frameworks: Framework[];
  total: number;
  tests: (Partial<TestRecord> & { id: string; framework: Framework })[];
  nextCursor: string | null;
  scanErrors: number;
  hint: string | null;
}

function sortKeys(_key: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)));
}

const expected = await scan({ root: tradingWeb.root, patterns: tradingWeb.patterns, framework: 'playwright' });

describe.each(['2026-07-28', '2025-11-25'] as Era[])('a client of the %s revision', (era) => {
  let connection: Connection;
  beforeEach(async () => {
    connection = await connect(tradingWeb, era);
  });
  afterEach(() => connection.close());

  it('gets the seven tools, read-only, as recorded in tests/golden/tools.json', async () => {
    const { tools } = await connection.client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      'test_summary',
      'find_tests',
      'get_tests',
      'scan_diagnostics',
      'diff_tests',
      'get_run_commands',
      'audit_tests',
    ]);
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    }
    // Both revisions carry the same definitions; the SDK writes their keys in a different order.
    await expect(`${JSON.stringify(tools, sortKeys, 2)}\n`).toMatchFileSnapshot('golden/tools.json');
  });

  it("gets the server's name, version and instructions", () => {
    expect(connection.client.getServerVersion()).toMatchObject({ name: 'test-inventory-mcp', title: 'test-inventory' });
    expect(connection.client.getInstructions()).toBe(INSTRUCTIONS);
  });

  it('gets the skipped tests with their reasons, as structured content and as its JSON text', async () => {
    const result = await connection.client.callTool({ name: 'find_tests', arguments: { states: ['skip'] } });
    const answer = result.structuredContent as FoundTests;
    expect(answer.tests.map((test) => [test.framework, test.fullName, test.reason, test.condition])).toEqual([
      [
        'playwright',
        'price alerts > notifies when the price crosses above the alert',
        'Alerts only trigger while the market is open',
        'isMarketClosed()',
      ],
      [
        'playwright',
        'price alerts > does not notify for a price that was never reached',
        'Alerts only trigger while the market is open',
        'isMarketClosed()',
      ],
      [
        'playwright',
        'price alerts > deletes an alert',
        'Alerts only trigger while the market is open',
        'isMarketClosed()',
      ],
    ]);
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  });
});

describe('find_tests', () => {
  let connection: Connection;
  beforeEach(async () => {
    connection = await connect(tradingWeb);
  });
  afterEach(() => connection.close());

  it('returns the default keys of each test, with id and framework first', async () => {
    const answer = await call<FoundTests>(connection.client, 'find_tests', { states: ['expectedToFail'] });
    expect(answer).toEqual({
      frameworks: ['playwright'],
      total: 1,
      tests: [
        {
          id: '228b371fb6239871',
          framework: 'playwright',
          fullName: 'backtests > exports trades to CSV',
          relativeFilePath: 'tests/backtest.spec.ts',
          lineStart: 20,
          state: 'expectedToFail',
          reason: null,
          condition: null,
          tags: ['@backtest'],
        },
      ],
      nextCursor: null,
      scanErrors: 0,
      hint: null,
    });
  });

  it('picks the keys named in fields, and keeps id and framework', async () => {
    const answer = await call<FoundTests>(connection.client, 'find_tests', {
      states: ['fixme'],
      fields: ['stateSource', 'annotations'],
    });
    expect(answer.tests.map((test) => Object.keys(test))).toEqual(
      Array.from({ length: 4 }, () => ['id', 'framework', 'stateSource', 'annotations']),
    );
  });

  it('combines filters, as test-inventory does', async () => {
    const reasonless = await call<FoundTests>(connection.client, 'find_tests', { withoutReason: true });
    expect(reasonless.tests.map((test) => test.fullName)).toEqual([
      'backtests > exports trades to CSV',
      'login > asks for a one-time code on a new device',
    ]);
    const smoke = await call<FoundTests>(connection.client, 'find_tests', { tags: ['@smoke'], grep: 'ORDER' });
    expect(smoke.tests.map((test) => test.fullName)).toEqual(
      expected.tests
        .filter((test) => test.tags.includes('@smoke') && /order/i.test(test.fullName))
        .map((test) => test.fullName),
    );
    const only = await call<FoundTests>(connection.client, 'find_tests', { only: true });
    expect(only.total).toBe(0);
  });

  it('filters conditional states before counting and paging skipped or deferred tests', async () => {
    const skipped = expected.tests.filter((test) => ['skip', 'fixme', 'expectedToFail'].includes(test.state));
    const unconditional = skipped.filter((test) => !test.isConditional);
    expect(unconditional.length).toBeGreaterThan(1);
    expect(unconditional.length).toBeLessThan(skipped.length);
    const answer = await call<FoundTests>(connection.client, 'find_tests', {
      states: ['skip', 'fixme', 'expectedToFail'],
      unconditional: true,
      limit: 1,
    });
    expect(answer.total).toBe(unconditional.length);
    expect(answer.nextCursor).toEqual(expect.any(String));
    expect(answer.tests.map((test) => test.id)).toEqual(unconditional.slice(0, 1).map((test) => test.id));
  });

  it('keeps the tests one of the projects runs, after their grep', async () => {
    const answer = await call<FoundTests>(connection.client, 'find_tests', { projects: ['mobile-smoke'], limit: 100 });
    const runs = expected.tests.filter((test) => test.projects?.includes('mobile-smoke'));
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.length).toBeLessThan(expected.tests.length);
    expect(answer.tests.map((test) => test.id)).toEqual(runs.map((test) => test.id));
    const desktop = await call<FoundTests>(connection.client, 'find_tests', { projects: ['chromium', 'mobile-smoke'] });
    // A title built at run time meets mobile-smoke's grep, so the scan can't tell which projects run that test.
    expect(expected.tests.filter((test) => test.projects === null).map((test) => test.hasDynamicTitle)).toEqual([true]);
    expect(desktop.total).toBe(expected.tests.length - 1);
  });

  it('keeps the tests a change to a file can affect, with paths from the project root', async () => {
    const related = ['pages/orders-blotter.ts'];
    const answer = await call<FoundTests>(connection.client, 'find_tests', { related, fields: ['fullName'] });
    expect(answer.tests.map((test) => test.fullName)).toEqual(
      filterInventory(expected, { related }).tests.map((test) => test.fullName),
    );
    expect(answer.total).toBeGreaterThan(0);
    const summary = await call<{ summary: { testCount: number }; commands: { framework: string }[] }>(
      connection.client,
      'test_summary',
      { related },
    );
    expect(summary.summary.testCount).toBe(answer.total);
    expect(summary.commands[0]?.framework).toBe('playwright');
  });

  it('refuses a changed file outside the project', async () => {
    expect(await callError(connection.client, 'find_tests', { related: ['../shared/fees.ts'] })).toBe(
      'The file "../shared/fees.ts" is outside the project. Changed files are relative to the project root, as ' +
        '`git diff --name-only` writes them, and cannot start with "/" or a drive, or contain "..".',
    );
  });

  it('says how big the scan was when no test matches', async () => {
    const answer = await call<FoundTests>(connection.client, 'find_tests', { grep: 'margin call' });
    expect(answer.hint).toBe('No test matches; the scan found 31 tests in 11 files.');
  });

  it('pages through every test in file and line order with nextCursor', async () => {
    const pages: FoundTests[] = [await call<FoundTests>(connection.client, 'find_tests', { limit: 12 })];
    while (pages[pages.length - 1].nextCursor !== null) {
      const cursor = pages[pages.length - 1].nextCursor;
      pages.push(await call<FoundTests>(connection.client, 'find_tests', { limit: 12, cursor }));
    }
    expect(pages.map((page) => page.tests.length)).toEqual([12, 12, 7]);
    expect(pages[0].hint).toBe('Showing 12 of 31. Pass nextCursor as `cursor` for more, or narrow the filters.');
    expect(pages[2].hint).toBeNull();
    expect(pages.flatMap((page) => page.tests.map((test) => test.id))).toEqual(expected.tests.map((test) => test.id));
  });

  it('refuses a cursor from other filters, and one it never returned', async () => {
    const first = await call<FoundTests>(connection.client, 'find_tests', { limit: 2 });
    expect(await callError(connection.client, 'find_tests', { states: ['active'], cursor: first.nextCursor })).toBe(
      'The results changed since this cursor was returned: the files, or the other arguments, are not the same. ' +
        'Call again without `cursor`.',
    );
    expect(await callError(connection.client, 'find_tests', { cursor: 'page-2' })).toBe(
      '`cursor` is not a nextCursor this server returned. Call again without `cursor`.',
    );
  });

  it("passes on test-inventory's message for a grep that is not a regular expression", async () => {
    expect(await callError(connection.client, 'find_tests', { grep: '(limit' })).toBe(
      'filter.grep must be a regular expression: Invalid regular expression: /(limit/i: Unterminated group.',
    );
  });

  it('rejects a state it does not know, listing the ones it does', async () => {
    const message = await callError(connection.client, 'find_tests', { states: ['skipped'] });
    expect(message).toContain('states');
    expect(message).toContain('"expectedToFail"');
  });
});

describe('test_summary', () => {
  let connection: Connection;
  beforeEach(async () => {
    connection = await connect(tradingWeb);
  });
  afterEach(() => connection.close());

  it("returns test-inventory's combined and per-runner summary, with empty commands and null groups by default", async () => {
    const answer = await call(connection.client, 'test_summary');
    expect(answer).toEqual({
      frameworks: ['playwright'],
      summary: expected.summary,
      runners: [
        {
          framework: 'playwright',
          frameworkVersion: '1.63.0',
          summary: expected.summary,
          configs: expected.configs,
          scanErrors: 0,
        },
      ],
      groups: null,
      total: null,
      nextCursor: null,
      commands: [],
      scanErrors: 0,
      hint: null,
    });
  });

  it('counts the tests each project runs, with the configs that name the projects', async () => {
    const answer = await call<{
      runners: { configs: ConfigRecord[] }[];
      groups: { key: string }[];
    }>(connection.client, 'test_summary', { states: ['active'], groupBy: 'project' });
    expect(
      answer.runners.flatMap((runner) =>
        runner.configs.flatMap((config) => (config.projects ?? []).map((project) => project.name)),
      ),
    ).toEqual(['chromium', 'webkit', 'mobile-smoke']);
    const active = expected.tests.filter((test) => test.state === 'active');
    expect(answer.groups.map((group) => group)).toEqual(
      ['chromium', 'mobile-smoke', 'webkit'].map((key) => {
        const runs = active.filter((test) => test.projects?.includes(key));
        return expect.objectContaining({ key, testCount: runs.length, activeCount: runs.length }) as object;
      }),
    );
  });

  it('counts the matching tests of each file or runner, sorted by key', async () => {
    const answer = await call<{ summary: { testCount: number; fileCount: number }; groups: object[] }>(
      connection.client,
      'test_summary',
      { states: ['skip', 'fixme'], groupBy: 'file' },
    );
    expect(answer.summary).toMatchObject({ testCount: 7, fileCount: 11 });
    expect(answer.groups).toEqual([
      {
        key: 'tests/alerts.spec.ts',
        testCount: 3,
        activeCount: 0,
        skipCount: 3,
        fixmeCount: 0,
        todoCount: 0,
        expectedToFailCount: 0,
        notLoadedCount: 0,
      },
      {
        key: 'tests/login.spec.ts',
        testCount: 1,
        activeCount: 0,
        skipCount: 0,
        fixmeCount: 1,
        todoCount: 0,
        expectedToFailCount: 0,
        notLoadedCount: 0,
      },
      {
        key: 'tests/orders/limit-orders.spec.ts',
        testCount: 1,
        activeCount: 0,
        skipCount: 0,
        fixmeCount: 1,
        todoCount: 0,
        expectedToFailCount: 0,
        notLoadedCount: 0,
      },
      {
        key: 'tests/price-stream.spec.ts',
        testCount: 2,
        activeCount: 0,
        skipCount: 0,
        fixmeCount: 2,
        todoCount: 0,
        expectedToFailCount: 0,
        notLoadedCount: 0,
      },
    ]);

    const byRunner = await call<{ groups: { key: string; testCount: number }[] }>(connection.client, 'test_summary', {
      states: ['skip', 'fixme'],
      groupBy: 'runner',
    });
    expect(byRunner.groups).toEqual([expect.objectContaining({ key: 'playwright', testCount: 7 })]);
  });

  it('counts the tests of each tag and pages the groups', async () => {
    const first = await call<{ groups: { key: string; testCount: number }[]; total: number; nextCursor: string }>(
      connection.client,
      'test_summary',
      { groupBy: 'tag', limit: 3 },
    );
    const rest = await call<{ groups: { key: string; testCount: number }[]; nextCursor: null }>(
      connection.client,
      'test_summary',
      { groupBy: 'tag', limit: 3, cursor: first.nextCursor },
    );
    expect([...first.groups, ...rest.groups].map((group) => [group.key, group.testCount])).toEqual(
      Object.entries(expected.summary.tagCounts),
    );
    expect(first.total).toBe(4);
    expect(rest.nextCursor).toBeNull();
  });
});

describe('get_tests', () => {
  let connection: Connection;
  beforeEach(async () => {
    connection = await connect(tradingWeb);
  });
  afterEach(() => connection.close());

  it('returns every key of the tests stamped with framework in the order asked, with their diagnostics', async () => {
    const quote = expected.tests.find((test) => test.id === '8be9925edcd4647c') as TestRecord;
    const login = expected.tests.find((test) => test.id === 'dbb8916ae393be67') as TestRecord;
    const answer = await call<{
      frameworks: Framework[];
      tests: StampedTestRecord[];
      diagnostics: StampedDiagnostic[];
      notFound: string[];
      hint: string;
    }>(connection.client, 'get_tests', {
      ids: ['8be9925edcd4647c', '0000000000000000', 'dbb8916ae393be67', '8be9925edcd4647c'],
    });
    expect(answer.frameworks).toEqual(['playwright']);
    expect(answer.tests).toEqual([
      { framework: 'playwright', ...quote },
      { framework: 'playwright', ...login },
    ]);
    expect(answer.diagnostics.map((diagnostic) => [diagnostic.framework, diagnostic.code])).toEqual([
      ['playwright', 'dynamic-title'],
    ]);
    expect(answer.notFound).toEqual(['0000000000000000']);
    expect(answer.hint).toBe('Ids in notFound are not in this scan; find_tests returns the current ones.');
  });

  it('says nothing more when every id is found', async () => {
    const answer = await call(connection.client, 'get_tests', { ids: ['dbb8916ae393be67'] });
    expect(answer).toMatchObject({ diagnostics: [], notFound: [], hint: null });
  });

  it('returns as many tests as fit, and the other ids in remaining, as dependencies can be long', async () => {
    const ids = expected.tests.slice(0, 20).map((test) => test.id);
    const answer = await call<{ tests: StampedTestRecord[]; remaining: string[]; hint: string }>(
      connection.client,
      'get_tests',
      { ids },
    );
    expect(JSON.stringify(answer).length).toBeLessThanOrEqual(30_000);
    expect(answer.remaining.length).toBeGreaterThan(0);
    expect([...answer.tests.map((test) => test.id), ...answer.remaining]).toEqual(ids);
    expect(answer.hint).toBe('Ids in remaining were left out to keep the answer short; pass them again.');
  });

  it('takes at most 20 ids', async () => {
    const ids = Array.from({ length: 21 }, (_, index) => index.toString(16).padStart(16, '0'));
    expect(await callError(connection.client, 'get_tests', { ids })).toContain('ids');
  });
});

describe('scan_diagnostics', () => {
  let connection: Connection;
  beforeEach(async () => {
    connection = await connect(tradingWeb);
  });
  afterEach(() => connection.close());

  // The exchange simulator's suite uses values from an installed package, which the scan doesn't read.
  const withSimulator = { patterns: ['tests/**/*.spec.ts', 'sim/**/*.spec.ts'] };
  const codes = async (args: Record<string, unknown>) =>
    (
      await call<{ diagnostics: Diagnostic[] }>(connection.client, 'scan_diagnostics', { ...withSimulator, ...args })
    ).diagnostics.map((diagnostic) => `${diagnostic.relativeFilePath} ${diagnostic.code}`);

  it('returns every problem of the scan stamped with framework by default', async () => {
    const answer = await call(connection.client, 'scan_diagnostics', withSimulator);
    const scanned = await scan({ root: tradingWeb.root, ...withSimulator, framework: 'playwright' });
    expect(answer).toEqual({
      frameworks: ['playwright'],
      total: 4,
      diagnostics: scanned.diagnostics.map((diagnostic) => ({ framework: 'playwright', ...diagnostic })),
      nextCursor: null,
      hint: null,
    });
  });

  it('keeps the problems of a level, a code, a file or a folder', async () => {
    expect(await codes({ levels: ['error'] })).toEqual([]);
    expect(await codes({ codes: ['dynamic-title', 'unresolved-tag'] })).toEqual([
      'sim/halted-symbols.spec.ts dynamic-title',
      'sim/halted-symbols.spec.ts unresolved-tag',
      'tests/quotes.spec.ts dynamic-title',
    ]);
    expect(await codes({ path: 'tests/quotes.spec.ts' })).toEqual(['tests/quotes.spec.ts dynamic-title']);
    expect(await codes({ path: 'sim' })).toEqual([
      'sim/halted-symbols.spec.ts test-in-loop',
      'sim/halted-symbols.spec.ts dynamic-title',
      'sim/halted-symbols.spec.ts unresolved-tag',
    ]);
    expect(await codes({ path: 'sim/' })).toHaveLength(3);
  });

  it('pages the problems', async () => {
    const first = await call<{ diagnostics: Diagnostic[]; nextCursor: string; hint: string }>(
      connection.client,
      'scan_diagnostics',
      { ...withSimulator, limit: 2 },
    );
    expect(first.diagnostics).toHaveLength(2);
    expect(first.hint).toBe('Showing 2 of 4. Pass nextCursor as `cursor` for more, or narrow the filters.');
  });
});

describe('expandCases', () => {
  let connection: Connection;
  beforeEach(async () => {
    connection = await connect(tradingWeb);
  });
  afterEach(() => connection.close());

  it('lists each pass of a loop as its own test, with the name the runner gives it', async () => {
    const args = { grep: 'live quote', fields: ['fullName', 'caseIndex', 'caseCount'] };
    const plain = await call<FoundTests>(connection.client, 'find_tests', args);
    expect(plain.tests).toEqual([
      {
        id: '8be9925edcd4647c',
        framework: 'playwright',
        fullName: 'quotes > `shows a live quote for ${symbol}`',
        caseIndex: null,
        caseCount: 4,
      },
    ]);
    const expanded = await call<FoundTests>(connection.client, 'find_tests', { ...args, expandCases: true });
    expect(expanded.tests.map((test) => [test.fullName, test.caseIndex, test.caseCount])).toEqual([
      ['quotes > shows a live quote for AAPL', 0, 1],
      ['quotes > shows a live quote for MSFT', 1, 1],
      ['quotes > shows a live quote for NVDA', 2, 1],
      ['quotes > shows a live quote for AMZN', 3, 1],
    ]);
  });

  it('finds the ids of expanded tests only when get_tests expands too, and counts the runner tests', async () => {
    const found = await call<FoundTests>(connection.client, 'find_tests', { grep: 'AMZN', expandCases: true });
    const ids = found.tests.map((test) => test.id);
    const expanded = await call<{ tests: TestRecord[]; notFound: string[] }>(connection.client, 'get_tests', {
      ids,
      expandCases: true,
    });
    expect(expanded.tests.map((test) => test.title)).toEqual(['shows a live quote for AMZN']);
    const plain = await call<{ notFound: string[] }>(connection.client, 'get_tests', { ids });
    expect(plain.notFound).toEqual(ids);
    const summary = (args: Record<string, unknown>) =>
      call<{ summary: { testCount: number } }>(connection.client, 'test_summary', args);
    expect((await summary({ expandCases: true })).summary.testCount).toBe((await summary({})).summary.testCount + 3);
  });
});

describe('a server started without test files', () => {
  let connection: Connection;
  beforeEach(async () => {
    connection = await connect({ root: path.dirname(tradingWeb.root), framework: null, patterns: [] });
  });
  afterEach(() => connection.close());

  it('discovers and scans all runners in a multi-runner workspace automatically', async () => {
    const answer = await call<{ frameworks: Framework[]; runners: { framework: Framework }[] }>(
      connection.client,
      'test_summary',
    );
    expect(answer.frameworks).toEqual(['playwright', 'vitest', 'jest']);
    expect(answer.runners.map((runner) => runner.framework)).toEqual(['playwright', 'vitest', 'jest']);
  });

  it('takes the runner the project in `directory` uses when the call names none', async () => {
    for (const [directory, framework] of [
      ['order-service', 'vitest'],
      ['settlement-service', 'jest'],
    ] as const) {
      const answer = await call<{ frameworks: string[]; summary: { testCount: number } }>(
        connection.client,
        'test_summary',
        { directory },
      );
      const scanned = await scan({ root: path.join(path.dirname(tradingWeb.root), directory), framework });
      expect(scanned.summary.testCount).toBeGreaterThan(0);
      expect(answer).toMatchObject({ frameworks: [framework], summary: { testCount: scanned.summary.testCount } });
    }
  });

  it('scans the files the configs run when a call gives no patterns', async () => {
    const answer = await call<{ summary: { testCount: number; fileCount: number } }>(
      connection.client,
      'test_summary',
      { directory: 'order-service', framework: 'vitest' },
    );
    const fromConfigs = await scan({
      root: path.join(path.dirname(tradingWeb.root), 'order-service'),
      framework: 'vitest',
    });
    expect(fromConfigs.summary.testCount).toBeGreaterThan(0);
    expect(answer.summary).toMatchObject({
      testCount: fromConfigs.summary.testCount,
      fileCount: fromConfigs.summary.fileCount,
    });
  });

  it('scans the directory, framework and patterns a call gives', async () => {
    const answer = await call<{
      frameworks: string[];
      runners: { frameworkVersion: string | null }[];
      summary: { testCount: number };
    }>(connection.client, 'test_summary', {
      directory: 'order-service',
      framework: 'vitest',
      patterns: ['tests/**/*.test.ts'],
    });
    const orderService = await scan({
      root: path.join(path.dirname(tradingWeb.root), 'order-service'),
      patterns: ['tests/**/*.test.ts'],
      framework: 'vitest',
    });
    expect(answer.frameworks).toEqual(['vitest']);
    expect(answer.runners[0]?.frameworkVersion).toBe(orderService.frameworkVersion);
    expect(answer.summary.testCount).toBe(14);
  });

  it('says when no file matched, in every scan tool', async () => {
    const args = { directory: 'order-service', framework: 'vitest', patterns: ['e2e/**/*.spec.ts'] };
    const hint =
      'No test file was found, so there is nothing to report: check `patterns` and `directory`; scan_diagnostics says why.';
    expect(await call(connection.client, 'test_summary', args)).toMatchObject({ hint });
    expect(await call(connection.client, 'find_tests', args)).toMatchObject({ total: 0, hint });
    expect(await call(connection.client, 'get_tests', { ...args, ids: ['dbb8916ae393be67'] })).toMatchObject({
      hint: `${hint} Ids in notFound are not in this scan; find_tests returns the current ones.`,
    });
    expect(await call(connection.client, 'scan_diagnostics', args)).toMatchObject({ hint });
    expect(await call(connection.client, 'get_run_commands', args)).toMatchObject({ commands: [], hint });
    expect(await call(connection.client, 'audit_tests', args)).toMatchObject({ hint });
  });
});

it('includes one finding for a shared hook when core supplies hook locations', () => {
  const hook = {
    id: 'orders',
    framework: 'jest' as const,
    relativeFilePath: 'orders.test.ts',
    lineStart: 1,
    fullName: 'beforeAll',
    detail: '500ms',
  };
  expect(auditWaitFindings({ tests: [], sharedHooks: [hook] })).toEqual([hook]);
  expect(auditWaitFindings({ tests: [] })).toEqual([]);
});

interface AuditTestsAnswer {
  nextCursor: string | null;
  frameworks: Framework[];
  summary: Summary;
  counts: Record<AuditCategory, number>;
  fixedWaitsSummary: {
    testCount: number;
    totalPerTestMs: number;
    totalSharedHookMs: number;
  };
  findings: AuditFindingsMap;
  truncatedCategories: AuditCategory[];
  scanErrors: number;
  hint: string | null;
}

describe('audit_tests and quality/strictness filters', () => {
  const tempDirs: string[] = [];
  const makeTempDir = (prefix: string): string => {
    const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), prefix)));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  });

  it('audits all 12 categories, stamps scan-errors, skips disk uncollected search with patterns, and filters quality flags', async () => {
    const root = makeTempDir('ti-mcp-audit-');
    mkdirSync(path.join(root, 'tests'), { recursive: true });
    mkdirSync(path.join(root, 'orphan'), { recursive: true });
    mkdirSync(path.join(root, 'packages/mystery/tests'), { recursive: true });
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ devDependencies: { vitest: '3.0.0' } }));
    writeFileSync(
      path.join(root, 'vitest.config.ts'),
      'export default { test: { include: ["tests/**/*.test.ts"] } };\n',
    );
    // Uncollected candidate test file on disk outside vitest.config.ts include.
    writeFileSync(
      path.join(root, 'orphan/uncollected-settlement.test.ts'),
      `import { expect, test } from 'vitest';
test('settles T+1 equities batch', () => { expect(true).toBe(true); });
`,
    );
    // Subpackage with dynamic config include producing unknownFiles (`unknown` category).
    writeFileSync(
      path.join(root, 'packages/mystery/package.json'),
      JSON.stringify({ name: 'mystery-desk', devDependencies: { vitest: '3.0.0' } }),
    );
    writeFileSync(
      path.join(root, 'packages/mystery/vitest.config.ts'),
      'const suite = process.env.DESK_SUITE;\nexport default { test: { include: [suite] } };\n',
    );
    writeFileSync(
      path.join(root, 'packages/mystery/tests/unknown-hedge.test.ts'),
      `import { expect, test } from 'vitest';
test('hedges delta exposure', () => { expect(0).toBe(0); });
`,
    );
    // Separate focused file so tests in quality.test.ts stay active instead of becoming `notLoaded` behind `.only`.
    writeFileSync(
      path.join(root, 'tests/focused.test.ts'),
      `import { expect, test } from 'vitest';
test.only('focuses urgent margin liquidation', () => { expect(marginLevel).toBe(100); });
`,
    );
    // Collected test file exercising vacuous, unawaited, ineffective, empty, no-assertions, skipped, skipped-without-reason, fixed-waits.
    writeFileSync(
      path.join(root, 'tests/quality.test.ts'),
      `import { expect, test } from 'vitest';
const computeMidpoint = (bid: number, ask: number) => (bid + ask) / 2;
void computeMidpoint;
test('checks vacuous literal quote identity', () => { expect(1).toBe(1); });
test('forgets await on async order rejection', async () => { expect(Promise.reject(new Error('rejected'))).rejects.toThrow(); });
test('swallows assertion failure inside catch', () => {
  try {
    expect(fillPrice).toBe(101);
  } catch {
    // swallowed
  }
});
test('leaves order audit callback empty', () => {});
test('computes venue midpoint without asserting it', () => { const midpoint = 101; return midpoint; });
test.skip('defers auction close check without reason', () => { expect(1).toBe(1); });
test('sleeps with hardcoded timeout before fill poll', async () => {
  await new Promise((resolve) => setTimeout(resolve, 250.5));
  expect(status).toBe('filled');
});
test('sleeps with dynamic retry backoff', async () => {
  await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
  expect(status).toBe('filled');
});
`,
    );
    // Broken syntax test file producing an error-level scan diagnostic.
    writeFileSync(
      path.join(root, 'tests/broken-syntax.test.ts'),
      "import { test } from 'vitest';\ntest('fails to parse truncated order ticket', () => {\n",
    );

    const connection = await connect({ root, framework: null, patterns: [] });
    try {
      const report = await call<AuditTestsAnswer>(connection.client, 'audit_tests');
      expect(report.frameworks).toEqual(['vitest']);
      expect(report.counts.uncollected).toBe(1);
      expect(report.counts.unknown).toBe(1);
      expect(report.counts.focused).toBe(1);
      expect(report.counts.vacuous).toBeGreaterThanOrEqual(1);
      expect(report.counts.unawaited).toBe(1);
      expect(report.counts.ineffective).toBe(1);
      expect(report.counts.empty).toBe(1);
      expect(report.counts['no-assertions']).toBe(1);
      expect(report.counts.skipped).toBe(1);
      expect(report.counts['skipped-without-reason']).toBe(1);
      expect(report.counts['fixed-waits']).toBe(2);
      // The mystery package's config, whose test files can't be told, and the file cut off in the middle of a test.
      expect(report.counts['scan-errors']).toBe(2);
      expect(report.findings['scan-errors'].map((item) => [item.code, item.relativeFilePath])).toEqual([
        ['config-value-unknown', 'packages/mystery/vitest.config.ts'],
        ['parse-error', 'tests/broken-syntax.test.ts'],
      ]);
      expect(report.fixedWaitsSummary).toEqual({
        testCount: 2,
        totalPerTestMs: 250.5,
        totalSharedHookMs: 0,
      });
      expect(report.findings.uncollected).toEqual([{ relativeFilePath: 'orphan/uncollected-settlement.test.ts' }]);
      expect(report.findings.unknown).toEqual([{ relativeFilePath: 'packages/mystery/tests/unknown-hedge.test.ts' }]);
      expect(report.findings['scan-errors'].map((item) => item.framework)).toEqual(['vitest', 'vitest']);
      expect(report.truncatedCategories).toEqual([]);

      // Filtering by `categories` populates only requested findings keys while keeping all 12 keys present and full `counts`.
      const narrowed = await call<AuditTestsAnswer>(connection.client, 'audit_tests', {
        categories: ['unawaited', 'fixed-waits'],
        maxPerCategory: 1,
      });
      expect(narrowed.counts.focused).toBe(1);
      expect(narrowed.findings.focused).toEqual([]);
      expect(narrowed.findings.unawaited).toHaveLength(1);
      expect(narrowed.findings['fixed-waits']).toHaveLength(1);
      expect(narrowed.truncatedCategories).toEqual(['fixed-waits']);
      expect(narrowed.hint).toContain('truncated: fixed-waits');
      expect(narrowed.nextCursor).toBeNull();
      const options = { categories: ['fixed-waits'], maxPerCategory: 1 };
      const first = await call<AuditTestsAnswer>(connection.client, 'audit_tests', options);
      const cursor = first.nextCursor;
      expect(first.hint).toContain('nextCursor');
      expect(await callError(connection.client, 'audit_tests', { cursor })).toContain('one audit category');
      const last = await call<AuditTestsAnswer>(connection.client, 'audit_tests', { ...options, cursor });
      expect(last.nextCursor).toBeNull();
      expect(last.counts).toEqual(report.counts);
      expect([...first.findings['fixed-waits'], ...last.findings['fixed-waits']]).toEqual(
        report.findings['fixed-waits'],
      );
      expect(await callError(connection.client, 'audit_tests', { categories: ['skipped'], cursor })).toContain(
        'results changed',
      );

      // Explicit `patterns` skips disk uncollected/unknown search just as `auditWorkspace` does.
      const withPatterns = await call<AuditTestsAnswer>(connection.client, 'audit_tests', {
        framework: 'vitest',
        patterns: ['tests/quality.test.ts'],
      });
      expect(withPatterns.counts.uncollected).toBe(0);
      expect(withPatterns.counts.unknown).toBe(0);

      // Quality boolean filters on `find_tests` match exact predicates.
      const findMatchingNames = async (filter: Record<string, unknown>) =>
        (
          await call<FoundTests>(connection.client, 'find_tests', {
            framework: 'vitest',
            patterns: ['tests/quality.test.ts'],
            ...filter,
          })
        ).tests.map((item) => item.fullName);

      expect(await findMatchingNames({ unawaited: true })).toEqual(['forgets await on async order rejection']);
      expect(await findMatchingNames({ ineffective: true })).toEqual(['swallows assertion failure inside catch']);
      expect(await findMatchingNames({ emptyBody: true })).toEqual(['leaves order audit callback empty']);
      expect(await findMatchingNames({ withoutAssertions: true })).toEqual([
        'computes venue midpoint without asserting it',
      ]);
      expect(await findMatchingNames({ hasFixedWaits: true })).toEqual([
        'sleeps with hardcoded timeout before fill poll',
        'sleeps with dynamic retry backoff',
      ]);
      expect(await findMatchingNames({ vacuous: true })).toContain('checks vacuous literal quote identity');
    } finally {
      await connection.close();
    }
  });

  it('pages all uncollected paths and invalidates the cursor after a file edit', async () => {
    const root = makeTempDir('ti-mcp-orders-');
    writeFileSync(path.join(root, 'vitest.config.ts'), "export default {test:{ include:['tests/**'] }}");
    for (let i = 0; i < 207; i++)
      writeFileSync(path.join(root, `order-${i}.test.ts`), "test('closes a position',()=>{})");
    const connection = await connect({ root, framework: 'vitest', patterns: [] });
    try {
      const options = { categories: ['uncollected'], maxPerCategory: 200 };
      const first = await call<AuditTestsAnswer>(connection.client, 'audit_tests', options);
      const cursor = first.nextCursor;
      const last = await call<AuditTestsAnswer>(connection.client, 'audit_tests', { ...options, cursor });
      expect(last.nextCursor).toBeNull();
      expect(last.counts.uncollected).toBe(207);
      expect(
        new Set([...first.findings.uncollected, ...last.findings.uncollected].map((item) => item.relativeFilePath))
          .size,
      ).toBe(207);
      writeFileSync(path.join(root, 'margin.test.ts'), "test('calculates margin',()=>{})");
      expect(await callError(connection.client, 'audit_tests', { ...options, cursor })).toContain('results changed');
    } finally {
      await connection.close();
    }
  });

  it('caps audit_tests findings below MAX_CHARACTERS when large findings would overflow the response size limit', async () => {
    const root = makeTempDir('ti-mcp-audit-large-');
    mkdirSync(path.join(root, 'tests'), { recursive: true });
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ devDependencies: { vitest: '3.0.0' } }));
    writeFileSync(
      path.join(root, 'vitest.config.ts'),
      'export default { test: { include: ["tests/**/*.test.ts"] } };\n',
    );
    const hugeTests = Array.from({ length: 80 }, (_, index) => {
      const pad = 'portfolio-rebalance-leg-'.repeat(15);
      return `test.skip('defers rebalance leg ${index} ${pad}', () => {});`;
    }).join('\n');
    writeFileSync(path.join(root, 'tests/rebalance.test.ts'), `import { test } from 'vitest';\n${hugeTests}\n`);

    const connection = await connect({ root, framework: null, patterns: [] });
    try {
      const report = await call<AuditTestsAnswer>(connection.client, 'audit_tests', { maxPerCategory: 80 });
      expect(JSON.stringify(report).length).toBeLessThanOrEqual(30_000);
      expect(report.counts.skipped).toBe(80);
      expect(report.findings.skipped.length).toBeLessThan(80);
      expect(report.findings.skipped.length).toBeGreaterThan(0);
      expect(report.truncatedCategories).toContain('skipped');
    } finally {
      await connection.close();
    }
  });
});
