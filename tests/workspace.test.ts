import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ConfigRecord, Framework, Summary } from 'test-inventory';
import { afterEach, describe, expect, it } from 'vitest';
import type { StampedDiagnostic, StampedRunCommand, StampedTestRecord } from '../src/server.ts';
import { call, callError, connect, unconfigured } from './helpers.ts';

interface WorkspaceSummaryResult {
  frameworks: Framework[];
  summary: Summary;
  runners: {
    framework: Framework;
    frameworkVersion: string | null;
    summary: Summary;
    configs: ConfigRecord[];
    scanErrors: number;
  }[];
  groups: { key: string; testCount: number }[] | null;
  total: number | null;
  nextCursor: string | null;
  commands: StampedRunCommand[];
  scanErrors: number;
  hint: string | null;
}

const tempDirs: string[] = [];

function makeProject(files: Record<string, string>): string {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'ti-mcp-workspace-')));
  tempDirs.push(dir);
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(dir, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true });
});

describe('unified workspace-first tools', () => {
  it('discovers all runners across a multi-runner workspace, searches, fetches ids, lists diagnostics and narrows by directory', async () => {
    const connection = await connect(unconfigured);
    try {
      const full = await call<WorkspaceSummaryResult>(connection.client, 'test_summary', { groupBy: 'runner' });
      expect(full.frameworks).toEqual(['playwright', 'vitest', 'jest']);
      expect(full.runners.map((runner) => runner.framework)).toEqual(['playwright', 'vitest', 'jest']);
      expect(full.commands).toEqual([]);
      expect(full.summary.testCount).toBe(full.runners.reduce((sum, runner) => sum + runner.summary.testCount, 0));
      expect(full.scanErrors).toBe(full.runners.reduce((sum, runner) => sum + runner.scanErrors, 0));
      expect(full.groups?.map((group) => group.key)).toEqual(['jest', 'playwright', 'vitest']);

      const web = await call<WorkspaceSummaryResult>(connection.client, 'test_summary', { directory: 'trading-web' });
      expect(web.frameworks).toEqual(['playwright']);

      const found = await call<{
        frameworks: Framework[];
        tests: { id: string; framework: Framework; fullName: string }[];
      }>(connection.client, 'find_tests', { states: ['skip'], limit: 100 });
      expect(found.frameworks).toEqual(['playwright', 'vitest', 'jest']);
      const runnerSet = new Set(found.tests.map((test) => test.framework));
      expect(runnerSet.has('playwright')).toBe(true);
      expect(runnerSet.has('vitest')).toBe(true);

      // Fetch one Playwright id and one Vitest id together in a single get_tests call.
      const pwId = found.tests.find((test) => test.framework === 'playwright')?.id as string;
      const vtId = found.tests.find((test) => test.framework === 'vitest')?.id as string;
      const fetched = await call<{ frameworks: Framework[]; tests: StampedTestRecord[] }>(
        connection.client,
        'get_tests',
        { ids: [vtId, pwId] },
      );
      expect(fetched.tests.map((test) => [test.id, test.framework])).toEqual([
        [vtId, 'vitest'],
        [pwId, 'playwright'],
      ]);

      const diagnostics = await call<{ frameworks: Framework[]; diagnostics: StampedDiagnostic[] }>(
        connection.client,
        'scan_diagnostics',
      );
      expect(diagnostics.frameworks).toEqual(['playwright', 'vitest', 'jest']);
      expect(diagnostics.diagnostics.every((item) => ['playwright', 'vitest', 'jest'].includes(item.framework))).toBe(
        true,
      );

      const outside = await callError(connection.client, 'test_summary', { directory: '..' });
      expect(outside).toContain('outside the project');
    } finally {
      await connection.close();
    }
  });

  it('returns empty results with a clear hint across tools when no runner is detected', async () => {
    const root = makeProject({ 'README.md': '# Trading notes\n' });
    const connection = await connect({ root, framework: null, patterns: [] });
    try {
      const summary = await call<WorkspaceSummaryResult>(connection.client, 'test_summary');
      expect(summary.frameworks).toEqual([]);
      expect(summary.runners).toEqual([]);
      expect(summary.summary.testCount).toBe(0);
      expect(summary.commands).toEqual([]);
      expect(summary.scanErrors).toBe(0);
      expect(summary.hint).toContain('No supported test runner');

      const found = await call<{ frameworks: Framework[]; total: number; hint: string }>(
        connection.client,
        'find_tests',
      );
      expect(found.frameworks).toEqual([]);
      expect(found.total).toBe(0);
      expect(found.hint).toContain('No supported test runner');

      const diagnostics = await call<{ frameworks: Framework[]; total: number; hint: string }>(
        connection.client,
        'scan_diagnostics',
      );
      expect(diagnostics.frameworks).toEqual([]);
      expect(diagnostics.total).toBe(0);
      expect(diagnostics.hint).toContain('No supported test runner');

      const commands = await call<{ frameworks: Framework[]; commands: StampedRunCommand[]; hint: string }>(
        connection.client,
        'get_run_commands',
        { related: ['README.md'] },
      );
      expect(commands.frameworks).toEqual([]);
      expect(commands.commands).toEqual([]);
      expect(commands.hint).toContain('No supported test runner');
    } finally {
      await connection.close();
    }
  });

  it('supports explicit frameworks and related commands in test_summary', async () => {
    const connection = await connect(unconfigured);
    try {
      const subset = await call<WorkspaceSummaryResult>(connection.client, 'test_summary', {
        frameworks: ['playwright', 'vitest'],
        states: ['skip', 'fixme'],
      });
      expect(subset.frameworks).toEqual(['playwright', 'vitest']);
      expect(subset.summary.activeCount).toBe(0);
      expect(subset.summary.skipCount + subset.summary.fixmeCount).toBe(subset.summary.testCount);

      const affected = await call<WorkspaceSummaryResult>(connection.client, 'test_summary', {
        related: ['trading-web/tests/login.spec.ts', 'order-service/src/risk/daily-loss-limit.ts'],
      });
      expect(
        affected.commands.some((item) => item.framework === 'playwright' && item.command.includes('playwright')),
      ).toBe(true);
      expect(affected.commands.some((item) => item.framework === 'vitest' && item.command.includes('vitest'))).toBe(
        true,
      );

      const noAffected = await call<WorkspaceSummaryResult>(connection.client, 'test_summary', {
        directory: 'trading-web',
        related: ['trading-web/README-missing.md'],
      });
      expect(noAffected.commands).toEqual([]);
      expect(noAffected.hint).toContain('No test command matches the changed files.');
    } finally {
      await connection.close();
    }
  });

  it('reports hints for zero matched files, single and multiple scan errors, and rejects bad inputs', async () => {
    const emptyFilesRoot = makeProject({
      'package.json': JSON.stringify({ name: 'empty-orders', devDependencies: { vitest: '5.1.1' } }),
      'vitest.config.ts': 'export default {};\n',
    });
    const emptyConn = await connect({ root: emptyFilesRoot, framework: null, patterns: [] });
    try {
      const empty = await call<WorkspaceSummaryResult>(emptyConn.client, 'test_summary');
      expect(empty.frameworks).toEqual(['vitest']);
      expect(empty.summary.fileCount).toBe(0);
      expect(empty.hint).toContain('No test file was found');
    } finally {
      await emptyConn.close();
    }

    const oneErrorRoot = makeProject({
      'package.json': JSON.stringify({ name: 'broken-orders', devDependencies: { vitest: '5.1.1' } }),
      'vitest.config.ts': 'export default {};\n',
      'tests/broken.test.ts': 'import { test } from "vitest";\ntest("fills a limit order", () => {\n',
    });
    const oneErrConn = await connect({ root: oneErrorRoot, framework: null, patterns: ['tests/**/*.test.ts'] });
    try {
      const result = await call<WorkspaceSummaryResult>(oneErrConn.client, 'test_summary');
      expect(result.scanErrors).toBe(1);
      expect(result.hint).toContain('1 scan error:');

      const badPattern = await callError(oneErrConn.client, 'test_summary', { patterns: ['../outside.test.ts'] });
      expect(badPattern).toContain('outside');

      const badGrep = await callError(oneErrConn.client, 'test_summary', { grep: '[' });
      expect(badGrep).toContain('regular expression');
    } finally {
      await oneErrConn.close();
    }

    const twoErrorsRoot = makeProject({
      'package.json': JSON.stringify({ name: 'broken-orders', devDependencies: { vitest: '5.1.1' } }),
      'vitest.config.ts': 'export default {};\n',
      'tests/broken-a.test.ts': 'import { test } from "vitest";\ntest("fills limit order at venue A", () => {\n',
      'tests/broken-b.test.ts': 'import { test } from "vitest";\ntest("fills limit order at venue B", () => {\n',
    });
    const twoErrConn = await connect({ root: twoErrorsRoot, framework: null, patterns: [] });
    try {
      const result = await call<WorkspaceSummaryResult>(twoErrConn.client, 'test_summary');
      expect(result.scanErrors).toBe(2);
      expect(result.hint).toContain('2 scan errors:');
    } finally {
      await twoErrConn.close();
    }
  });
});
