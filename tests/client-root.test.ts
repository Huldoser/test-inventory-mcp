import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLIENT_CAPABILITIES_META_KEY, McpServer, type ServerContext } from '@modelcontextprotocol/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clientRootOf, localRoot } from '../src/client-root.ts';
import type { ServerConfig } from '../src/project.ts';
import { call, callError, connect, fixtures, tradingWeb, type Era, type Roots } from './helpers.ts';

const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'test-inventory-roots-')));
const uri = (folder: string) => pathToFileURL(folder).href;
const orderService = path.join(fixtures, 'order-service');
/** Started without a project, in a folder without tests, as desktop clients start servers. */
const startedElsewhere: ServerConfig = { root: work, framework: null, patterns: [], explicitRoot: false };

beforeAll(() => {
  mkdirSync(path.join(work, 'desk/tests'), { recursive: true });
  mkdirSync(path.join(work, 'vault/tests'), { recursive: true });
  const code = "import { expect, test } from 'vitest';\ntest('fills limit order', () => { expect(fill).toBe(1); });\n";
  writeFileSync(path.join(work, 'desk/orders.test.ts'), code);
  writeFileSync(path.join(work, 'vault/tests/orders.test.ts'), code);
  symlinkSync(path.join(work, 'desk'), path.join(work, 'desk-link'), 'junction');
  symlinkSync(path.join(work, 'vault/tests'), path.join(work, 'desk/tests/vault'), 'junction');
});
afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

async function runners(config: ServerConfig, era: Era, roots?: Roots): Promise<string[]> {
  const { client, close } = await connect(config, era, roots);
  try {
    return (await call<{ frameworks: string[] }>(client, 'test_summary')).frameworks;
  } finally {
    await close();
  }
}

describe('localRoot', () => {
  it('takes the first folder on this machine, as a real path', () => {
    const roots = [
      'not a uri',
      'vscode-remote://ssh-remote+trading/desk',
      'file://fileserver/desk',
      uri(path.parse(work).root),
      uri(path.join(work, 'closed-desk')),
      uri(path.join(work, 'desk/orders.test.ts')),
      uri(path.join(work, 'desk-link')),
      uri(path.join(work, 'vault')),
    ];
    expect(localRoot(roots.map((item) => ({ uri: item })))).toBe(path.join(work, 'desk'));
  });

  it('is null when no root is such a folder', () => {
    expect(localRoot([])).toBeNull();
    expect(localRoot([{ uri: 'https://trading.example/desk' }])).toBeNull();
  });
});

describe.each(['2026-07-28', '2025-11-25'] as Era[])('a server started without a project, for a %s client', (era) => {
  it('scans the folder the client has open, and the next one after it changes', async () => {
    let open = tradingWeb.root;
    const { client, close } = await connect(startedElsewhere, era, { list: () => [uri(open)] });
    try {
      expect(await call(client, 'test_summary')).toMatchObject({ frameworks: ['playwright'] });
      open = orderService;
      expect(await call(client, 'test_summary')).toMatchObject({ frameworks: ['vitest'] });
    } finally {
      await close();
    }
  });

  it('keeps every path inside that folder', async () => {
    const { client, close } = await connect(startedElsewhere, era, { list: () => [uri(path.join(work, 'desk'))] });
    try {
      expect(await callError(client, 'find_tests', { directory: '..' })).toContain('outside the project');
      expect(await callError(client, 'find_tests', { directory: 'tests/vault' })).toContain('outside the project');
      expect(await callError(client, 'audit_tests', { patterns: ['../vault/**'] })).toContain('outside');
      expect(await callError(client, 'audit_tests', { framework: 'vitest', patterns: ['**/*.test.ts'] })).toContain(
        'outside the project',
      );
      const saved = { before: '../vault/base.json', after: '../vault/head.json' };
      expect(await callError(client, 'diff_tests', saved)).toMatch(/outside the project|does not exist/);
    } finally {
      await close();
    }
  });

  it('scans the folder it was started in when the client has no local folder open, or no roots', async () => {
    const config = { ...startedElsewhere, root: orderService };
    expect(await runners(config, era, { list: () => [] })).toEqual(['vitest']);
    expect(await runners(config, era)).toEqual(['vitest']);
  });

  it('does not ask for roots when the start command named the project', async () => {
    let asked = 0;
    const list = () => {
      asked += 1;
      return [uri(tradingWeb.root)];
    };
    const config = { ...startedElsewhere, root: orderService };
    expect(await runners({ ...config, explicitRoot: true }, era, { list })).toEqual(['vitest']);
    expect(await runners({ ...config, explicitRoot: undefined }, era, { list })).toEqual(['vitest']);
    expect(asked).toBe(0);
  });
});

describe('a 2025-11-25 client that says when its roots change', () => {
  it('is asked again only after it says so, even while it is answering', async () => {
    let asked = 0;
    let open = tradingWeb.root;
    const { client, close } = await connect(startedElsewhere, '2025-11-25', {
      listChanged: true,
      list: async () => {
        asked += 1;
        const answer = [uri(open)];
        if (asked === 1) {
          open = orderService;
          await changed();
        }
        return answer;
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Clients of the 2025 revisions send it.
    const changed = () => client.sendRootsListChanged();
    try {
      await call(client, 'test_summary');
      expect(await call(client, 'test_summary')).toMatchObject({ frameworks: ['vitest'] });
      expect(asked).toBe(2);
      await call(client, 'test_summary');
      expect(asked).toBe(2);
      open = tradingWeb.root;
      await changed();
      expect(await call(client, 'test_summary')).toMatchObject({ frameworks: ['playwright'] });
      expect(asked).toBe(3);
    } finally {
      await close();
    }
  });
});

describe('a client that fails to list its roots', () => {
  it('gets the folder the server was started in, and is asked again on the next call', async () => {
    let ready = false;
    const { client, close } = await connect({ ...startedElsewhere, root: orderService }, '2025-11-25', {
      listChanged: true,
      list: () => {
        if (!ready) throw new Error('No desk is open yet');
        return [uri(tradingWeb.root)];
      },
    });
    try {
      expect(await call(client, 'test_summary')).toMatchObject({ frameworks: ['vitest'] });
      ready = true;
      expect(await call(client, 'test_summary')).toMatchObject({ frameworks: ['playwright'] });
    } finally {
      await close();
    }
  });

  it('is not asked twice in one call when it answers without roots', async () => {
    const find = clientRootOf(new McpServer({ name: 'test-inventory-mcp', version: '1.0.0' }));
    const envelope = { [CLIENT_CAPABILITIES_META_KEY]: { roots: {} } };
    const ctx = { mcpReq: { envelope, inputResponses: {} } } as unknown as ServerContext;
    expect(await find(ctx)).toBeNull();
  });

  it('can cancel the call while it is asked', async () => {
    const controller = new AbortController();
    const { client, close } = await connect(startedElsewhere, '2025-11-25', {
      list: async () => {
        controller.abort(new Error('cancelled by the user'));
        await new Promise((resolve) => setTimeout(resolve, 50));
        return [];
      },
    });
    try {
      const pending = client.callTool({ name: 'test_summary', arguments: {} }, { signal: controller.signal });
      await expect(pending).rejects.toThrow('cancelled by the user');
    } finally {
      await close();
    }
  });
});
