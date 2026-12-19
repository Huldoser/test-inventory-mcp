import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_CACHE_LIMIT = 8;
export const DEFAULT_CACHE_TTL_MS = 10_000;

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

/** Bounded in-memory LRU cache with a short wall-clock TTL. */
export class TtlLruCache<V> {
  private readonly entries = new Map<string, CacheEntry<V>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries: number, ttlMs: number) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  get(key: string, now: number): V | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    if (now >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, now: number): void {
    this.entries.delete(key);
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value as string;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { value, expiresAt: now + this.ttlMs });
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

/** Deterministic SHA-256 key over JSON-serializable option tuples. */
export function stableKey(parts: unknown): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

async function runGitOrNull(args: string[], cwd: string, signal?: AbortSignal): Promise<string | null> {
  signal?.throwIfAborted();
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      signal,
    });
    return stdout;
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

/** Resolves a git revision to its 40-character commit OID, or null when not resolvable. */
export async function resolveGitRef(cwd: string, ref: string, signal?: AbortSignal): Promise<string | null> {
  const out = await runGitOrNull(
    ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`],
    cwd,
    signal,
  );
  return out === null ? null : out.trim();
}

/** Reports whether the git working tree containing `cwd` has staged, unstaged or untracked edits. */
export async function hasUncommittedChanges(cwd: string, signal?: AbortSignal): Promise<boolean> {
  const out = await runGitOrNull(['status', '--porcelain=v1'], cwd, signal);
  return out !== null && out.trim().length > 0;
}

async function statToken(file: string): Promise<string> {
  try {
    const info = await lstat(file, { bigint: true });
    return `${String(info.mode)}:${String(info.size)}:${String(info.mtimeNs)}:${String(info.ctimeNs)}`;
  } catch {
    return 'deleted';
  }
}

async function walkDirectory(root: string, current: string, entries: string[], signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const children = await readdir(current, { withFileTypes: true });
  for (const child of children) {
    if (child.name === 'node_modules') continue;
    const full = path.join(current, child.name);
    const relative = path.relative(root, full).split(path.sep).join('/');
    const info = await lstat(full, { bigint: true });
    entries.push(
      `${relative}:${String(info.mode)}:${String(info.size)}:${String(info.mtimeNs)}:${String(info.ctimeNs)}`,
    );
    if (child.isDirectory()) {
      await walkDirectory(root, full, entries, signal);
    }
  }
}

/**
 * Fingerprints the live files under `scanRoot`: uses `HEAD` OID + `git status --porcelain=v1 -z -uall` + high-resolution
 * file stats for dirty/untracked entries inside a git repository, or recursive file mtimes/sizes outside git.
 */
export async function workspaceFingerprint(scanRoot: string, signal?: AbortSignal): Promise<string> {
  const rawToplevel = await runGitOrNull(['rev-parse', '--show-toplevel'], scanRoot, signal);
  const hash = createHash('sha256');
  if (rawToplevel !== null) {
    const toplevel = rawToplevel.trim();
    const [rawHead, rawPorcelain] = await Promise.all([
      runGitOrNull(['rev-parse', '--verify', '--quiet', 'HEAD'], toplevel, signal),
      runGitOrNull(['status', '--porcelain=v1', '-z', '-uall'], toplevel, signal),
    ]);
    const headOid = rawHead === null ? 'UNBORN' : rawHead.trim();
    const porcelain = rawPorcelain as string;
    const tokens = porcelain.split('\0').filter((token) => token.length > 0);
    const dirtyPaths: string[] = [];
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      dirtyPaths.push(token.slice(3));
      if (token.startsWith('R')) index += 1;
    }
    const dirtyStats = await Promise.all(
      dirtyPaths.map(async (relative) => `${relative}:${await statToken(path.join(toplevel, relative))}`),
    );
    hash.update(`git\0${toplevel}\0${headOid}\0${porcelain}\0${dirtyStats.join('\0')}`);
    return hash.digest('hex');
  }
  const entries: string[] = [];
  await walkDirectory(scanRoot, scanRoot, entries, signal);
  entries.sort();
  hash.update(`fs\0${entries.join('\0')}`);
  return hash.digest('hex');
}
