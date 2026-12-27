import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import * as filesystem from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scan, scanSource, type DiffFinding, type WorkspaceInventory } from 'test-inventory';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { clearSavedDiffCache, MAX_INVENTORY_BYTES, readInventory } from '../src/saved-inventory.ts';
import { CHANGE_RECORD_FIELDS } from '../src/schema.ts';
import { call, callError, connect, type Connection } from './helpers.ts';

vi.mock('node:fs/promises', { spy: true });

const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'inventory-diff-')));
const root = path.join(work, 'desk');
let connection: Connection;
const code = `import { test, expect } from 'vitest';
test('quotes the bid', () => expect(187.25).toBeGreaterThan(0));
test('quotes the ask', () => expect(187.75).toBeGreaterThan(0));`;
const before = scanSource({ code, relativeFilePath: 'tests/quotes.test.ts', framework: 'vitest' });
const after = scanSource({
  code: code.replaceAll('quotes the', 'prices the'),
  relativeFilePath: 'tests/quotes.test.ts',
  framework: 'vitest',
});
const pwBefore = scanSource({
  code: `import { test, expect } from '@playwright/test';
test('submits limit order ticket', async ({ page }) => { await expect(page).toHaveTitle('Orders'); });`,
  relativeFilePath: 'e2e/ticket.spec.ts',
  framework: 'playwright',
});
const pwAfter = scanSource({
  code: `import { test, expect } from '@playwright/test';
test.skip('submits limit order ticket', async ({ page }) => { await expect(page).toHaveTitle('Orders'); });`,
  relativeFilePath: 'e2e/ticket.spec.ts',
  framework: 'playwright',
});

beforeAll(async () => {
  mkdirSync(root);
  writeFileSync(path.join(root, 'base.json'), JSON.stringify(before));
  writeFileSync(path.join(root, 'head.json'), JSON.stringify(after));

  const wsBefore: WorkspaceInventory = {
    schemaVersion: 1,
    tool: before.tool,
    frameworks: ['playwright', 'vitest'],
    summary: before.summary,
    inventories: [pwBefore, before],
  };
  const wsAfter: WorkspaceInventory = {
    schemaVersion: 1,
    tool: after.tool,
    frameworks: ['playwright', 'vitest'],
    summary: after.summary,
    inventories: [pwAfter, after],
  };
  const wsEmpty: WorkspaceInventory = {
    schemaVersion: 1,
    tool: before.tool,
    frameworks: [],
    summary: { ...before.summary, fileCount: 0, testCount: 0, activeCount: 0 },
    inventories: [],
  };
  writeFileSync(path.join(root, 'ws-base.json'), JSON.stringify(wsBefore));
  writeFileSync(path.join(root, 'ws-head.json'), JSON.stringify(wsAfter));
  writeFileSync(path.join(root, 'ws-empty.json'), JSON.stringify(wsEmpty));

  writeFileSync(path.join(root, 'invalid.json'), '{');
  writeFileSync(path.join(root, 'projected.json'), '{}');
  writeFileSync(path.join(work, 'outside.json'), JSON.stringify(before));
  symlinkSync(path.join(work, 'outside.json'), path.join(root, 'linked.json'), 'file');
  writeFileSync(path.join(root, 'large.json'), '');
  truncateSync(path.join(root, 'large.json'), MAX_INVENTORY_BYTES + 1);
  connection = await connect({ root, patterns: [], framework: 'vitest' });
});

afterAll(async () => {
  await connection.close();
  rmSync(work, { recursive: true, force: true });
});

describe('diff_tests saved JSON mode', () => {
  it('accepts a saved scan inside a project rooted at the filesystem root', async () => {
    const volume = path.parse(root).root;
    expect(await readInventory(volume, path.join(root, 'base.json'))).toEqual(before);
  });

  it('pages concise projected change records from saved inventories, caches across pages, and stamps framework', async () => {
    clearSavedDiffCache();
    const readSpy = vi.spyOn(filesystem, 'readFile');
    const args = { before: 'base.json', after: 'head.json', limit: 1 };
    const expectedKeys = ['id', ...CHANGE_RECORD_FIELDS];
    const first = await call<{
      frameworks: string[];
      baseCommit: null;
      headCommit: null;
      includesWorkingTree: boolean;
      total: number;
      nextCursor: string;
      findings: DiffFinding[];
      changes: { framework: string; match: string; before: Record<string, unknown> }[];
    }>(connection.client, 'diff_tests', args);
    expect(first).toMatchObject({
      frameworks: ['vitest'],
      baseCommit: null,
      headCommit: null,
      includesWorkingTree: false,
      total: 2,
      findings: [],
      summary: { renamed: 2, changed: 2 },
      changes: [{ framework: 'vitest', match: 'bodyHash' }],
    });
    expect(Object.keys(first.changes[0]?.before ?? {})).toEqual(expectedKeys);
    expect(first.changes[0]?.before).not.toHaveProperty('dependencies');
    expect(first.changes[0]?.before?.id).toBe(before.tests[1]?.id);
    expect(readSpy).toHaveBeenCalledTimes(2);

    const next = await call<{
      total: number;
      nextCursor: null;
      changes: { framework: string; before: Record<string, unknown> }[];
    }>(connection.client, 'diff_tests', { ...args, cursor: first.nextCursor });
    // Second page hits the saved-JSON diff LRU cache without reading either file again.
    expect(readSpy).toHaveBeenCalledTimes(2);
    expect(next).toMatchObject({
      total: 2,
      nextCursor: null,
      changes: [{ framework: 'vitest', before: { id: before.tests[0]?.id } }],
    });
    readSpy.mockRestore();
  });

  it('surfaces failure-hiding findings of skipped tests and of files a config no longer runs', async () => {
    const result = await call<{
      findings: DiffFinding[];
    }>(connection.client, 'diff_tests', { before: 'ws-base.json', after: 'ws-head.json' });
    expect(result.findings).toEqual([
      expect.objectContaining({
        category: 'newly-skipped',
        relativeFilePath: 'e2e/ticket.spec.ts',
        fullName: 'submits limit order ticket',
      }),
    ]);

    const desk = path.join(root, 'excluded-desk');
    mkdirSync(path.join(desk, 'tests'), { recursive: true });
    writeFileSync(path.join(desk, 'tests/quotes.test.ts'), code);
    const scanWith = async (exclude: string[]) => {
      writeFileSync(
        path.join(desk, 'vitest.config.ts'),
        `export default { test: { exclude: ${JSON.stringify(exclude)} } };\n`,
      );
      return JSON.stringify(await scan({ root: desk, framework: 'vitest', patterns: ['tests/*.test.ts'] }));
    };
    writeFileSync(path.join(root, 'guardrail-before.json'), await scanWith([]));
    writeFileSync(path.join(root, 'guardrail-after.json'), await scanWith(['tests/quotes.test.ts']));
    const excluded = await call<{ guardrails: { kind: string }[]; findings: DiffFinding[]; findingsTotal: number }>(
      connection.client,
      'diff_tests',
      { before: 'guardrail-before.json', after: 'guardrail-after.json' },
    );
    expect(excluded.guardrails.map((item) => item.kind)).toEqual(['file-excluded']);
    expect(excluded.findings.map((item) => item.category)).toEqual(['uncollected', 'guardrails']);
    expect(excluded.findingsTotal).toBe(2);
  });

  it('shows the findings that fit and the total when every test of a large suite was skipped', async () => {
    const suite = (call: string) =>
      Array.from(
        { length: 300 },
        (_, order) => `${call}('fills limit order ${order}', () => { expect(fills[${order}]).toBe(1); });`,
      );
    for (const [file, call] of [
      ['large-before.json', 'test'],
      ['large-after.json', 'test.skip'],
    ] as const) {
      const source = `import { expect, test } from 'vitest';\n${suite(call).join('\n')}\n`;
      writeFileSync(
        path.join(root, file),
        JSON.stringify(scanSource({ code: source, relativeFilePath: 'tests/fills.test.ts', framework: 'vitest' })),
      );
    }
    const first = await call<{
      findings: DiffFinding[];
      findingsTotal: number;
      changes: unknown[];
      nextCursor: string;
      hint: string;
    }>(connection.client, 'diff_tests', { before: 'large-before.json', after: 'large-after.json' });
    expect(first.findingsTotal).toBe(300);
    expect(JSON.stringify(first.findings).length).toBeLessThan(11_000);
    expect(first.hint).toContain(`Showing ${first.findings.length} of 300 findings`);
    // Each page has room for its changes next to the findings.
    expect(first.changes.length).toBeGreaterThan(5);
    expect(JSON.stringify(first).length).toBeLessThanOrEqual(30_000);
  });

  it('auto-detects and compares saved WorkspaceInventory files across multiple runners', async () => {
    const result = await call<{
      frameworks: string[];
      summary: { newlySkipped: number; renamed: number };
      runners: { framework: string; changeCount: number }[];
      changes: { framework: string }[];
    }>(connection.client, 'diff_tests', { before: 'ws-base.json', after: 'ws-head.json' });
    expect(result.frameworks).toEqual(['playwright', 'vitest']);
    expect(result.summary.newlySkipped).toBe(1);
    expect(result.summary.renamed).toBe(2);
    expect(result.runners.map((runner) => [runner.framework, runner.changeCount])).toEqual([
      ['playwright', 1],
      ['vitest', 2],
    ]);
    expect(result.changes.map((change) => change.framework)).toEqual(['playwright', 'vitest', 'vitest']);

    const empty = await call<{ frameworks: string[]; hint: string }>(connection.client, 'diff_tests', {
      before: 'ws-empty.json',
      after: 'ws-empty.json',
    });
    expect(empty.frameworks).toEqual([]);
    expect(empty.hint).toContain('No supported test runner');
  });

  it('returns an empty answer with a hint for unchanged saved inventories', async () => {
    const result = await call<{ total: number; changes: unknown[]; nextCursor: null; hint: string }>(
      connection.client,
      'diff_tests',
      { before: 'base.json', after: 'base.json' },
    );
    expect(result).toMatchObject({
      total: 0,
      changes: [],
      nextCursor: null,
    });
    expect(result.hint).toContain('No test changes');
  });

  it('refuses mismatched or invalid argument combinations for diff_tests', async () => {
    expect(await callError(connection.client, 'diff_tests', {})).toContain('Pass `baseRef`');
    expect(await callError(connection.client, 'diff_tests', { baseRef: 'HEAD', before: 'base.json' })).toContain(
      'not both',
    );
    expect(await callError(connection.client, 'diff_tests', { before: 'base.json' })).toContain(
      'both `before` and `after`',
    );
    expect(await callError(connection.client, 'diff_tests', { headRef: 'HEAD' })).toContain('requires `baseRef`');
    expect(
      await callError(connection.client, 'diff_tests', {
        before: 'base.json',
        after: 'head.json',
        framework: 'vitest',
      }),
    ).toContain('omit scan options');
    expect(await callError(connection.client, 'diff_tests', { before: 'ws-base.json', after: 'head.json' })).toContain(
      'must both be single-runner inventories or both be workspace inventories',
    );
  });

  it.each([
    ['missing.json', 'does not exist'],
    ['invalid.json', 'is not JSON'],
    ['projected.json', 'complete schema v1'],
    ['../outside.json', 'outside the project'],
    ['linked.json', 'outside the project'],
    ['.', 'is not a file'],
    ['large.json', 'exceeds 128 MiB'],
  ])('refuses saved input %s with a corrective error', async (file, message) => {
    expect(await callError(connection.client, 'diff_tests', { before: file, after: 'head.json' })).toContain(message);
  });

  it('refuses a directory where a saved inventory is expected', async () => {
    expect(await callError(connection.client, 'diff_tests', { before: 'base.json', after: '..' })).toContain(
      'outside the project',
    );
    mkdirSync(path.join(root, 'inventories'));
    expect(await callError(connection.client, 'diff_tests', { before: 'inventories', after: 'head.json' })).toContain(
      'is not a file',
    );
  });

  it('cancels saved-file reads before touching the file system', async () => {
    const controller = new AbortController();
    const reason = new Error('The agent cancelled the saved quote comparison.');
    controller.abort(reason);
    await expect(readInventory(root, 'base.json', controller.signal)).rejects.toBe(reason);
  });
});
