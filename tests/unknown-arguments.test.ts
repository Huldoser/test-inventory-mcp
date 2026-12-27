import { describe, expect, it } from 'vitest';
import { callError, connect, tradingWeb } from './helpers.ts';

describe.each(['2026-07-28', '2025-11-25'] as const)('%s unknown tool arguments', (era) => {
  it.each([
    ['test_summary', {}],
    ['find_tests', {}],
    ['get_tests', { ids: ['EXAMPLE'] }],
    ['scan_diagnostics', {}],
    ['diff_tests', { baseRef: 'HEAD' }],
    ['get_run_commands', { related: ['tests/login.spec.ts'] }],
    ['audit_tests', {}],
  ] as const)('refuses unrecognized keys in %s before running it', async (name, args) => {
    const connection = await connect(tradingWeb, era);
    try {
      expect(await callError(connection.client, name, { ...args, EXAMPLEUnknown: true })).toContain('EXAMPLEUnknown');
    } finally {
      await connection.close();
    }
  });
});
