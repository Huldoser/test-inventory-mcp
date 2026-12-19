import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as filesystem from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseCommandLine } from '../src/command-line.ts';
import { assertFilesInside, clearScanCache, relatedIn, scanWorkspaceProject } from '../src/project.ts';
import { call, callError, connect, type Connection } from './helpers.ts';

vi.mock('node:fs/promises', { spy: true });

// A desk project next to a folder outside it, so a link and a path can try to reach out. The temporary folder is used
// as given: on Windows it has 8.3 short names (RUNNER~1), which the root and the folders of tool calls must agree on.
const work = mkdtempSync(path.join(tmpdir(), 'test-inventory-mcp-'));
const root = path.join(work, 'desk');
let connection: Connection;

beforeAll(async () => {
  mkdirSync(path.join(root, 'tests'), { recursive: true });
  mkdirSync(path.join(root, 'pages'));
  writeFileSync(path.join(root, 'pages', 'order-ticket.ts'), 'export const stopPrice = () => 187.25;');
  mkdirSync(path.join(work, 'outside'));
  writeFileSync(
    path.join(work, 'outside', 'quotes.test.ts'),
    "import { test } from 'vitest'; test('quotes an external venue', () => {});",
  );
  writeFileSync(
    path.join(root, 'tests', 'stop-loss.spec.ts'),
    "import { test } from '@playwright/test';\nimport { stopPrice } from '../pages/order-ticket.ts';\ntest('triggers a stop-loss order at the stop price', async () => { stopPrice(); });\n",
  );
  writeFileSync(
    path.join(root, 'tests', 'trailing-stop.spec.ts'),
    "import { test } from '@playwright/test';\ntest('moves the stop up with the price', async () => {\n",
  );
  writeFileSync(
    path.join(root, 'tests', 'take-profit.spec.ts'),
    "import { test } from '@playwright/test';\ntest('closes the position at the target', async () =>\n",
  );
  // A junction needs no extra rights on Windows; elsewhere the type is ignored.
  symlinkSync(path.join(work, 'outside'), path.join(root, 'shared'), 'junction');
  symlinkSync(path.join(root, 'tests'), path.join(root, 'order-tests'), 'junction');
  const command = parseCommandLine(['tests/**/*.spec.ts', '--framework', 'playwright', '--root', root], {}, work);
  if (!('config' in command)) throw new Error(command.text);
  connection = await connect(command.config);
});

afterAll(async () => {
  await connection.close();
  rmSync(work, { recursive: true, force: true });
});

describe('what a tool call scans', () => {
  it.each(['tests', 'order-tests', path.join(root, 'tests')])(
    'keeps tests affected by a helper outside the scanned folder %s',
    async (directory) => {
      const args = { directory, patterns: ['stop-loss.spec.ts'], related: ['pages/order-ticket.ts'] };
      expect(await call(connection.client, 'find_tests', args)).toMatchObject({ total: 1 });
      expect(await call(connection.client, 'test_summary', args)).toMatchObject({ summary: { testCount: 1 } });
    },
  );
  it.each(['order-tests', path.join(root, 'tests')])(
    'keeps changed tests when the scanned directory is %s',
    async (directory) => {
      const args = { directory, patterns: ['stop-loss.spec.ts'], related: ['tests/stop-loss.spec.ts'] };
      expect(await call(connection.client, 'find_tests', args)).toMatchObject({ total: 1 });
      expect(await call(connection.client, 'test_summary', args)).toMatchObject({ summary: { testCount: 1 } });
    },
  );
  it('accepts a project subdirectory when the configured root is a filesystem root', async () => {
    const volume = path.parse(root).root;
    const workspace = await scanWorkspaceProject(
      { root: volume, framework: 'playwright', patterns: [] },
      {
        directory: path.relative(volume, root),
        patterns: ['tests/stop-loss.spec.ts'],
      },
    );
    expect(workspace.inventories[0].tests).toHaveLength(1);
  });
  it('keeps a completed scan when a source file disappears before the boundary check', async () => {
    clearScanCache();
    const original = (await vi.importActual<typeof filesystem>('node:fs/promises')).realpath;
    const canonical = await original(root);
    const spy = vi.spyOn(filesystem, 'realpath').mockImplementation(async (file, options) => {
      if (String(file).endsWith('stop-loss.spec.ts'))
        throw Object.assign(new Error('removed after scan'), { code: 'ENOENT' });
      return original(file, options as never);
    });
    try {
      const workspace = await scanWorkspaceProject(
        { root: canonical, framework: 'playwright', patterns: ['tests/stop-loss.spec.ts'] },
        {},
      );
      expect(workspace.inventories[0].tests).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });
  it('deduplicates repeated dependency paths during assertFilesInside', async () => {
    const original = (await vi.importActual<typeof filesystem>('node:fs/promises')).realpath;
    const canonical = await original(root);
    const spy = vi.spyOn(filesystem, 'realpath');
    spy.mockClear();
    await assertFilesInside(canonical, canonical, [
      'pages/order-ticket.ts',
      './pages/order-ticket.ts',
      'pages/order-ticket.ts',
    ]);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
  it('refuses test files reached through a link outside the project', async () => {
    expect(
      await callError(connection.client, 'find_tests', { framework: 'vitest', patterns: ['shared/*.test.ts'] }),
    ).toContain('outside the project');
  });
  it('refuses passing both framework and frameworks in one call', async () => {
    expect(await callError(connection.client, 'find_tests', { framework: 'playwright', frameworks: ['vitest'] })).toBe(
      'Pass either `framework` (one runner) or `frameworks` (a list of runners), not both.',
    );
  });
  it('counts the files that fail to parse as scan errors, and says where to look', async () => {
    const answer = await call(connection.client, 'find_tests');
    expect(answer).toMatchObject({
      total: 1,
      scanErrors: 2,
      hint: '2 scan errors: tests may be missing from this answer; scan_diagnostics lists them.',
    });
    const only = await call(connection.client, 'test_summary', {
      patterns: ['tests/stop-loss.spec.ts', 'tests/take-profit.spec.ts'],
    });
    expect(only).toMatchObject({
      scanErrors: 1,
      hint: '1 scan error: tests may be missing from this answer; scan_diagnostics lists them.',
    });
  });

  it('scans a folder inside the project', async () => {
    const answer = await call(connection.client, 'test_summary', {
      directory: 'tests',
      patterns: ['stop-loss.spec.ts'],
    });
    expect(answer).toMatchObject({ summary: { fileCount: 1, testCount: 1 }, scanErrors: 0 });
  });

  it('refuses a folder outside the project, also through a link', async () => {
    const outside = 'is outside the project. Pass a folder inside it, relative to the project root.';
    expect(await callError(connection.client, 'find_tests', { directory: '..' })).toBe(`The directory ".." ${outside}`);
    expect(await callError(connection.client, 'find_tests', { directory: '../outside' })).toBe(
      `The directory "../outside" ${outside}`,
    );
    expect(await callError(connection.client, 'find_tests', { directory: 'shared' })).toBe(
      `The directory "shared" ${outside}`,
    );
  });

  it('refuses a folder that is missing or is a file', async () => {
    expect(await callError(connection.client, 'find_tests', { directory: 'e2e' })).toBe(
      'The directory "e2e" does not exist in the project.',
    );
    expect(await callError(connection.client, 'find_tests', { directory: 'tests/stop-loss.spec.ts' })).toBe(
      '"tests/stop-loss.spec.ts" is a file. Pass the folder to scan, and the files as `patterns`.',
    );
  });

  it('refuses patterns that reach outside the folder', async () => {
    const rest =
      'reaches outside the folder it is scanned from. Patterns are relative to `directory` (the project root by ' +
      'default) and cannot start with "/" or a drive, or contain "..".';
    for (const pattern of [
      '../outside/**/*.spec.ts',
      'tests/../../outside/*.ts',
      '/etc/**',
      'C:\\Users\\**',
      '..\\**',
      '{../pages,.}/*.spec.ts',
      '{..,.}/pages/*.spec.ts',
      '@(../pages|tests)/*.spec.ts',
      '{tests,{../pages,spec}}/*.spec.ts',
      // Outside Windows a backslash escapes the next character, so these are `../` and `/etc` to the glob.
      '.\\./outside/*.spec.ts',
      'tests/\\.\\./\\.\\./outside/*.ts',
      '\\/etc/**',
    ]) {
      expect(await callError(connection.client, 'find_tests', { patterns: ['tests/**/*.spec.ts', pattern] })).toBe(
        `The pattern "${pattern}" ${rest}`,
      );
    }
  });

  it('uses the patterns of the start command for another framework a call names', async () => {
    const answer = await call(connection.client, 'test_summary', { framework: 'vitest' });
    expect(answer).toMatchObject({ frameworks: ['vitest'], summary: { fileCount: 3 } });
  });
});

describe('a cancelled tool call', () => {
  it('stops the scan with the reason the client gave', async () => {
    const controller = new AbortController();
    const reason = new Error('The agent cancelled the stop-loss question.');
    controller.abort(reason);
    const config = { root, framework: 'playwright' as const, patterns: ['tests/**/*.spec.ts'] };
    await expect(scanWorkspaceProject(config, {}, controller.signal)).rejects.toBe(reason);
  });
});

describe('relatedIn', () => {
  it('names changed files from the folder a call scans, including helpers elsewhere in the project', async () => {
    const canonical = await filesystem.realpath(root);
    expect(await relatedIn(canonical, undefined, ['pages/order-ticket.ts', '.\\fixtures\\index.ts'])).toEqual([
      'pages/order-ticket.ts',
      'fixtures/index.ts',
    ]);
    expect(await relatedIn(canonical, 'tests', ['tests/stop-loss.spec.ts', 'pages/order-ticket.ts'])).toEqual([
      'stop-loss.spec.ts',
      '../pages/order-ticket.ts',
    ]);
  });
});
