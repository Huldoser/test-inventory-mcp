import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  diffFindings,
  diffInventories,
  diffWorkspace,
  type DiffFinding,
  type Inventory,
  type WorkspaceDiff,
  type WorkspaceInventory,
} from 'test-inventory';
import { DEFAULT_CACHE_TTL_MS, stableKey, TtlLruCache } from './cache.ts';
import { isInside } from './project.ts';

/** Bounds the memory of parsing a saved scan before its schema is checked by the core. */
export const MAX_INVENTORY_BYTES = 128 * 1024 * 1024;

export interface SavedDiffResult {
  diff: WorkspaceDiff;
  findings: DiffFinding[];
}

/** Two, since each can hold most of two scans of up to `MAX_INVENTORY_BYTES`. */
const savedDiffCache = new TtlLruCache<SavedDiffResult>(2, DEFAULT_CACHE_TTL_MS);

/** Clears the in-memory saved-JSON diff cache. */
export function clearSavedDiffCache(): void {
  savedDiffCache.clear();
}

/** Keeps operating-system paths out of errors and preserves cancellation during a saved-file operation. */
async function readable<T>(file: string, signal: AbortSignal | undefined, read: () => Promise<T>): Promise<T> {
  try {
    signal?.throwIfAborted();
    const result = await read();
    signal?.throwIfAborted();
    return result;
  } catch {
    signal?.throwIfAborted();
    throw new Error(`The inventory "${file}" could not be read. Check that it still exists and is readable.`);
  }
}

async function statInventoryFile(
  root: string,
  file: string,
  signal?: AbortSignal,
): Promise<{ real: string; key: string }> {
  signal?.throwIfAborted();
  let real: string;
  try {
    real = await realpath(path.resolve(root, file));
  } catch {
    signal?.throwIfAborted();
    throw new Error(`The inventory "${file}" does not exist. Pass a saved JSON scan inside the project.`);
  }
  signal?.throwIfAborted();
  if (!isInside(root, real)) {
    throw new Error(`The inventory "${file}" is outside the project. Pass a saved JSON scan inside it.`);
  }
  const info = await readable(file, signal, () => stat(real, { bigint: true }));
  if (!info.isFile()) throw new Error(`The inventory "${file}" is not a file. Pass a saved JSON scan.`);
  if (info.size > BigInt(MAX_INVENTORY_BYTES))
    throw new Error(
      `The inventory "${file}" exceeds 128 MiB. Save a smaller scan with matching patterns or filters for both revisions.`,
    );
  return { real, key: `${real}:${String(info.size)}:${String(info.mtimeNs)}:${String(info.ctimeNs)}` };
}

async function readValidatedInventory(
  file: string,
  real: string,
  signal?: AbortSignal,
): Promise<Inventory | WorkspaceInventory> {
  const content = await readable(file, signal, () => readFile(real, { encoding: 'utf8', signal }));
  try {
    return JSON.parse(content) as Inventory | WorkspaceInventory;
  } catch {
    throw new Error(`The inventory "${file}" is not JSON. Save the full scan without --fields or --format jsonl.`);
  }
}

function isWorkspaceScan(value: Inventory | WorkspaceInventory): value is WorkspaceInventory {
  return 'inventories' in value;
}

function normalizeSavedDiff(
  previous: Inventory | WorkspaceInventory,
  next: Inventory | WorkspaceInventory,
): WorkspaceDiff {
  const prevIsWorkspace = isWorkspaceScan(previous);
  const nextIsWorkspace = isWorkspaceScan(next);
  if (prevIsWorkspace !== nextIsWorkspace) {
    throw new Error('`before` and `after` must both be single-runner inventories or both be workspace inventories.');
  }
  if (prevIsWorkspace && nextIsWorkspace) {
    return diffWorkspace(previous, next);
  }
  const single = diffInventories(previous as Inventory, next as Inventory);
  return {
    schemaVersion: single.schemaVersion,
    tool: single.tool,
    frameworks: [single.framework],
    beforeToolVersion: single.beforeToolVersion,
    afterToolVersion: single.afterToolVersion,
    hashesComparable: single.hashesComparable,
    summary: single.summary,
    diffs: [single],
    guardrails: single.guardrails,
    warnings: single.warnings,
  };
}

/** Reads a complete JSON scan inside the server's project; its contents remain untrusted project data. */
export async function readInventory(
  root: string,
  file: string,
  signal?: AbortSignal,
): Promise<Inventory | WorkspaceInventory> {
  const { real } = await statInventoryFile(root, file, signal);
  return readValidatedInventory(file, real, signal);
}

/** Compares two saved JSON inventories inside `root`, caching results by canonical path, size and times of change. */
export async function diffSavedInventories(
  root: string,
  beforeFile: string,
  afterFile: string,
  signal?: AbortSignal,
): Promise<SavedDiffResult> {
  const [beforeStat, afterStat] = await Promise.all([
    statInventoryFile(root, beforeFile, signal),
    statInventoryFile(root, afterFile, signal),
  ]);
  const key = stableKey([beforeStat.key, afterStat.key]);
  const cached = savedDiffCache.get(key, Date.now());
  if (cached !== undefined) return cached;
  const [previous, next] = await Promise.all([
    readValidatedInventory(beforeFile, beforeStat.real, signal),
    readValidatedInventory(afterFile, afterStat.real, signal),
  ]);
  const diff = normalizeSavedDiff(previous, next);
  const result: SavedDiffResult = { diff, findings: diffFindings(diff) };
  savedDiffCache.set(key, result, Date.now());
  return result;
}
