import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_CACHE_LIMIT = 8;
/** Long enough for an agent to think between calls; what is cached is checked against the disk on every call. */
export const DEFAULT_CACHE_TTL_MS = 300_000;
/** How many files are looked at together, so that a folder with many thousands can't run out of file handles. */
export const STAT_BATCH_SIZE = 64;

/** Files a scan reads from the scanned folder and every folder above it, to find a runner's version and its settings. */
const PROJECT_FILES = [
  'package.json',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'tsconfig.json',
  'jsconfig.json',
  '.nvmrc',
  '.node-version',
  '.bun-version',
];

/** What changes in `node_modules` when packages are installed; the packages themselves are too many to look at. */
const INSTALLED_FILES = [
  '',
  '.package-lock.json',
  '.modules.yaml',
  '.yarn-state.yml',
  '@playwright/test/package.json',
  'vitest/package.json',
  'jest/package.json',
  'mocha/package.json',
  'jasmine-core/package.json',
  'jasmine/package.json',
  'cypress/package.json',
  '@wdio/cli/package.json',
  '@types/bun/package.json',
  'bun-types/package.json',
];

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

/** Bounded in-memory LRU cache with a wall-clock TTL. */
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
    // Without optional locks, git doesn't write its index, which could get in the way of a git command run meanwhile.
    const { stdout } = await execFileAsync('git', ['--no-optional-locks', ...args], {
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

/** Resolves the current git index tree OID via `git write-tree`, or null when unmerged or outside git. */
export async function resolveStagedTree(cwd: string, signal?: AbortSignal): Promise<string | null> {
  const out = await runGitOrNull(['write-tree'], cwd, signal);
  return out === null ? null : out.trim();
}

/** Reports whether the git working tree containing `cwd` has staged, unstaged or untracked edits. */
export async function hasUncommittedChanges(cwd: string, signal?: AbortSignal): Promise<boolean> {
  const out = await runGitOrNull(['status', '--porcelain=v1'], cwd, signal);
  return out !== null && out.trim().length > 0;
}

/** Runs `work` on every item, a batch at a time. */
async function inBatches<T, R>(
  items: readonly T[],
  signal: AbortSignal | undefined,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let offset = 0; offset < items.length; offset += STAT_BATCH_SIZE) {
    signal?.throwIfAborted();
    results.push(...(await Promise.all(items.slice(offset, offset + STAT_BATCH_SIZE).map(work))));
  }
  return results;
}

/** What changes when a file is edited, replaced, or put back with its old modification time. */
async function look(
  file: string,
  read: typeof lstat,
): Promise<{ token: string; isFolder: boolean; changedAt: number }> {
  const info = await read(file, { bigint: true }).catch(() => null);
  if (info === null) return { token: `${file}:missing`, isFolder: false, changedAt: 0 };
  return {
    token: `${file}:${String(info.mode)}:${String(info.size)}:${String(info.mtimeNs)}:${String(info.ctimeNs)}`,
    isFolder: info.isDirectory(),
    changedAt: Number(info.ctimeMs),
  };
}

function installedIn(folder: string): string[] {
  return INSTALLED_FILES.map((file) => path.join(folder, 'node_modules', file));
}

/** `root` and every file and folder below it, with the packages installed there in place of the content of `node_modules`. */
async function filesBelow(root: string, signal?: AbortSignal): Promise<string[]> {
  const files = [root];
  const folders = [root];
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    signal?.throwIfAborted();
    // A folder that can't be read, or is gone by now, holds nothing the scan can read either.
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(folder, entry.name);
      if (entry.name === 'node_modules') files.push(...installedIn(folder));
      else if (entry.name !== '.git') {
        files.push(full);
        if (entry.isDirectory()) folders.push(full);
      }
    }
  }
  return files;
}

/** The project files and installed packages of a folder and of every folder above it. */
function environmentFiles(scanRoot: string): string[] {
  const files: string[] = [];
  for (let folder = scanRoot; ; folder = path.dirname(folder)) {
    files.push(...PROJECT_FILES.map((file) => path.join(folder, file)), ...installedIn(folder));
    if (path.dirname(folder) === folder) return files;
  }
}

async function digestOf(files: Iterable<string>, start: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256').update(start);
  for (const { token } of await inBatches([...new Set(files)].sort(), signal, (file) => look(file, lstat))) {
    hash.update(`\0${token}`);
  }
  return hash.digest('hex');
}

/** Fingerprints what a scan of a commit still takes from the disk: the installed packages and the files that name them. */
export async function environmentFingerprint(scanRoot: string, signal?: AbortSignal): Promise<string> {
  return digestOf(environmentFiles(scanRoot), 'environment', signal);
}

/** The paths `git status` lists, from the top of the repository; null when git can't tell. */
async function gitStatus(cwd: string, args: string[], signal?: AbortSignal): Promise<string | null> {
  return runGitOrNull(
    ['status', '--porcelain=v1', '-z', '-uall', '--no-renames', '--ignore-submodules=none', ...args],
    cwd,
    signal,
  );
}

/**
 * Fingerprints the live files under `scanRoot`. In a git repository: the commit, and the state of each file git reports
 * as changed, untracked or ignored, looking into the folders it lists as one, such as an ignored folder, a repository
 * inside this one or a submodule. Elsewhere, or when git fails: the state of every file. A scan reads files git ignores,
 * and those in folders such as `dist`, so none is left out but the content of `node_modules`.
 */
export async function workspaceFingerprint(scanRoot: string, signal?: AbortSignal): Promise<string> {
  const files = environmentFiles(scanRoot);
  const place = await runGitOrNull(['rev-parse', '--show-toplevel', '--show-prefix'], scanRoot, signal);
  const [toplevel, prefix, ...rest] = place?.split('\n') ?? [];
  // More lines mean a line break in the path itself, so where the repository is can't be told.
  const inGit = rest.length === 1;
  const ignoredBelow = ['--ignored=matching', '--', '.'];
  const [head, changed, ignored] = await Promise.all([
    inGit ? runGitOrNull(['rev-parse', '--verify', '--quiet', 'HEAD'], scanRoot, signal) : null,
    inGit ? gitStatus(scanRoot, prefix === '' ? ignoredBelow : [], signal) : null,
    inGit ? (prefix === '' ? Promise.resolve('') : gitStatus(scanRoot, ignoredBelow, signal)) : null,
  ]);
  if (changed === null || ignored === null) {
    return digestOf([...files, ...(await filesBelow(scanRoot, signal))], 'files', signal);
  }
  const listed = new Set<string>();
  for (const entry of `${changed}${ignored}`.split('\0').filter((item) => item !== '')) {
    const [above, ...installed] = entry.slice(3).split(/(?:^|\/)node_modules(?:\/|$)/);
    if (installed.length > 0) files.push(...installedIn(path.join(toplevel, above)));
    else listed.add(above);
  }
  const folders = await inBatches([...listed], signal, async (file) => {
    const { isFolder } = await look(path.join(toplevel, file), lstat);
    if (!isFolder) return [];
    const folder = `${file.replace(/\/$/, '')}/`;
    // The first when the scanned folder is itself in a folder git ignores. A folder elsewhere in the repository isn't
    // searched for tests, and a file in it that a test imports is looked at again by `CheckedCache`.
    if (prefix.startsWith(folder)) return filesBelow(scanRoot, signal);
    return folder.startsWith(prefix) ? filesBelow(path.join(toplevel, folder), signal) : [];
  });
  return digestOf(
    [...files, ...[...listed].map((file) => path.join(toplevel, file)), ...folders.flat()],
    `git\0${toplevel}\0${head ?? 'no commit'}\0${changed}\0${ignored}`,
    signal,
  );
}

interface Checked<V> {
  value: V;
  files: string[];
  digest: string;
}

/** The state of files, through links, and of the folders they are in, which changes when a file is added next to them. */
async function stateOf(files: string[], signal?: AbortSignal): Promise<{ digest: string; changedAt: number }> {
  const all = new Set(files.flatMap((file) => [file, path.dirname(file)]));
  const hash = createHash('sha256');
  let changedAt = 0;
  for (const seen of await inBatches([...all], signal, (file) => look(file, stat))) {
    hash.update(`${seen.token}\0`);
    changedAt = Math.max(changedAt, seen.changedAt);
  }
  return { digest: hash.digest('hex'), changedAt };
}

/**
 * Keeps answers together with the files they were read from. A fingerprint in the key can miss an edit, as to a file in
 * another repository or one git was told to assume unchanged, so those files are looked at again before an answer is
 * reused.
 */
export class CheckedCache<V> {
  private readonly entries = new TtlLruCache<Checked<V>>(DEFAULT_CACHE_LIMIT, DEFAULT_CACHE_TTL_MS);

  async get(key: string, signal?: AbortSignal): Promise<V | undefined> {
    const entry = this.entries.get(key, Date.now());
    if (entry === undefined) return undefined;
    return (await stateOf(entry.files, signal)).digest === entry.digest ? entry.value : undefined;
  }

  /** Keeps `value`, unless one of the files it was read from changed since `startedAt`, perhaps after it was read. */
  async set(key: string, value: V, files: string[], startedAt: number, signal?: AbortSignal): Promise<void> {
    const { digest, changedAt } = await stateOf(files, signal);
    if (changedAt < startedAt) this.entries.set(key, { value, files, digest }, Date.now());
  }

  clear(): void {
    this.entries.clear();
  }
}
