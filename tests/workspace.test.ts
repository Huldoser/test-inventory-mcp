import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ConfigRecord, Framework, RunCommand, Summary } from 'test-inventory';
import { afterEach, describe, expect, it } from 'vitest';
import { call, callError, connect, unconfigured } from './helpers.ts';

interface DiscoverResult {
  frameworks: Framework[];
  hint: string | null;
}

interface WorkspaceResult {
  frameworks: Framework[];
  summary: Summary;
  runners: {
    framework: Framework;
    frameworkVersion: string | null;
    summary: Summary;
    configs: ConfigRecord[];
    scanErrors: number;
  }[];
  commands: RunCommand[] | null;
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

describe('workspace tools (discover_runners and workspace_summary)', () => {
  it('discovers all runners across a multi-runner workspace and narrows by directory', async () => {
    const connection = await connect(unconfigured);
    try {
      const all = await call<DiscoverResult>(connection.client, 'discover_runners');
      expect(all).toEqual({
        frameworks: ['playwright', 'vitest', 'jest'],
        hint: null,
      });

      const web = await call<DiscoverResult>(connection.client, 'discover_runners', { directory: 'trading-web' });
      expect(web).toEqual({ frameworks: ['playwright'], hint: null });

      const outside = await callError(connection.client, 'discover_runners', { directory: '..' });
      expect(outside).toContain('outside the project');
    } finally {
      await connection.close();
    }
  });

  it('returns an empty list with a hint when no runner is detected', async () => {
    const root = makeProject({ 'README.md': '# Trading notes\n' });
    const connection = await connect({ root, framework: null, patterns: [] });
    try {
      const discovered = await call<DiscoverResult>(connection.client, 'discover_runners');
      expect(discovered.frameworks).toEqual([]);
      expect(discovered.hint).toContain('No supported test runner');

      const summary = await call<WorkspaceResult>(connection.client, 'workspace_summary');
      expect(summary.frameworks).toEqual([]);
      expect(summary.runners).toEqual([]);
      expect(summary.summary.testCount).toBe(0);
      expect(summary.commands).toBeNull();
      expect(summary.scanErrors).toBe(0);
      expect(summary.hint).toContain('No supported test runner');
    } finally {
      await connection.close();
    }
  });

  it('scans all runners, supports filters and related commands, and accepts explicit frameworks', async () => {
    const connection = await connect(unconfigured);
    try {
      const full = await call<WorkspaceResult>(connection.client, 'workspace_summary');
      expect(full.frameworks).toEqual(['playwright', 'vitest', 'jest']);
      expect(full.runners.map((runner) => runner.framework)).toEqual(['playwright', 'vitest', 'jest']);
      expect(full.commands).toBeNull();
      expect(full.summary.testCount).toBe(full.runners.reduce((sum, runner) => sum + runner.summary.testCount, 0));
      expect(full.scanErrors).toBe(full.runners.reduce((sum, runner) => sum + runner.scanErrors, 0));

      const subset = await call<WorkspaceResult>(connection.client, 'workspace_summary', {
        frameworks: ['playwright', 'vitest'],
        states: ['skip', 'fixme'],
      });
      expect(subset.frameworks).toEqual(['playwright', 'vitest']);
      expect(subset.summary.activeCount).toBe(0);
      expect(subset.summary.skipCount + subset.summary.fixmeCount).toBe(subset.summary.testCount);

      const affected = await call<WorkspaceResult>(connection.client, 'workspace_summary', {
        related: ['trading-web/tests/login.spec.ts', 'order-service/src/risk/daily-loss-limit.ts'],
      });
      expect(affected.commands).not.toBeNull();
      expect((affected.commands as RunCommand[]).some((item) => item.command.includes('playwright'))).toBe(true);
      expect((affected.commands as RunCommand[]).some((item) => item.command.includes('vitest'))).toBe(true);

      const noAffected = await call<WorkspaceResult>(connection.client, 'workspace_summary', {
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
      const empty = await call<WorkspaceResult>(emptyConn.client, 'workspace_summary');
      expect(empty.frameworks).toEqual(['vitest']);
      expect(empty.summary.fileCount).toBe(0);
      expect(empty.hint).toContain('No test file was found across the workspace');
    } finally {
      await emptyConn.close();
    }

    const oneErrorRoot = makeProject({
      'package.json': JSON.stringify({ name: 'broken-orders', devDependencies: { vitest: '5.1.1' } }),
      'vitest.config.ts': 'export default {};\n',
      'tests/broken.test.ts': 'import { test } from "vitest";\ntest("fills an order", () => {\n',
    });
    const oneErrConn = await connect({ root: oneErrorRoot, framework: null, patterns: ['tests/**/*.test.ts'] });
    try {
      const result = await call<WorkspaceResult>(oneErrConn.client, 'workspace_summary');
      expect(result.scanErrors).toBe(1);
      expect(result.hint).toContain('1 scan error:');

      const badPattern = await callError(oneErrConn.client, 'workspace_summary', { patterns: ['../outside.test.ts'] });
      expect(badPattern).toContain('outside');

      const badGrep = await callError(oneErrConn.client, 'workspace_summary', { grep: '[' });
      expect(badGrep).toContain('regular expression');
    } finally {
      await oneErrConn.close();
    }

    const twoErrorsRoot = makeProject({
      'package.json': JSON.stringify({ name: 'broken-orders', devDependencies: { vitest: '5.1.1' } }),
      'vitest.config.ts': 'export default {};\n',
      'tests/broken-a.test.ts': 'import { test } from "vitest";\ntest("fills order a", () => {\n',
      'tests/broken-b.test.ts': 'import { test } from "vitest";\ntest("fills order b", () => {\n',
    });
    const twoErrConn = await connect({ root: twoErrorsRoot, framework: null, patterns: [] });
    try {
      const result = await call<WorkspaceResult>(twoErrConn.client, 'workspace_summary');
      expect(result.scanErrors).toBe(2);
      expect(result.hint).toContain('2 scan errors:');
    } finally {
      await twoErrConn.close();
    }
  });
});
