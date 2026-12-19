import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { scanWorkspace, type Framework, type WorkspaceInventory } from 'test-inventory';
import { DEFAULT_CACHE_LIMIT, DEFAULT_CACHE_TTL_MS, stableKey, TtlLruCache, workspaceFingerprint } from './cache.ts';

/** What the server was started with. Tools scan inside `root` only. */
export interface ServerConfig {
  /** The project, as a real path. */
  root: string;
  /** Used when a tool call gives none; null when the start command named none, for every runner detected in the folder. */
  framework: Framework | null;
  /** Used when a tool call gives none; without them, the configs choose the test files. */
  patterns: string[];
}

/** The arguments every scan tool takes to choose which directory, runners and files to scan. */
export interface ScanArguments {
  directory?: string;
  framework?: Framework;
  frameworks?: Framework[];
  patterns?: string[];
  expandCases?: boolean;
  testPackages?: string[];
  assertionHelpers?: string[];
}

const scanCache = new TtlLruCache<WorkspaceInventory>(DEFAULT_CACHE_LIMIT, DEFAULT_CACHE_TTL_MS);

/** Clears the in-memory workspace scan cache. */
export function clearScanCache(): void {
  scanCache.clear();
}

/** Containment by path components, including a filesystem root and Windows drive roots. */
export function isInside(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * A pattern from a tool call stays inside the folder it is scanned from: no absolute path and no `..`. On Windows a
 * backslash separates folders, and elsewhere it escapes the next character, so `.\./` is `../` to the glob; a pattern
 * is refused when either reading leaves the folder, including brace and extglob alternatives, so the answer is the
 * same on every system.
 */
function checkPattern(pattern: string): void {
  const unescaped = pattern.replaceAll(/\\(.)/gs, '$1');
  if (
    path.posix.isAbsolute(unescaped) ||
    path.win32.isAbsolute(pattern) ||
    [...pattern.split(/[\\/]/), ...unescaped.split(/[/{}(),|]/)].includes('..')
  ) {
    throw new Error(
      `The pattern "${pattern}" reaches outside the folder it is scanned from. Patterns are relative to ` +
        '`directory` (the project root by default) and cannot start with "/" or a drive, or contain "..".',
    );
  }
}

/**
 * Changed files from the project root, as `git diff --name-only` writes them, named as the scan of `directory` names
 * them: from that folder. A helper elsewhere in the project can still be a dependency, named with `../`.
 */
export async function relatedIn(root: string, directory: string | undefined, files: string[]): Promise<string[]> {
  const real = directory === undefined ? root : await directoryIn(root, directory);
  const folder = path.relative(root, real).split(path.sep).join('/');
  return files.map((file) => {
    if (path.posix.isAbsolute(file) || path.win32.isAbsolute(file) || file.split(/[\\/]/).includes('..')) {
      throw new Error(
        `The file "${file}" is outside the project. Changed files are relative to the project root, as ` +
          '`git diff --name-only` writes them, and cannot start with "/" or a drive, or contain "..".',
      );
    }
    return path.posix.relative(folder, path.posix.normalize(file.replaceAll('\\', '/')));
  });
}

async function directoryIn(root: string, directory: string): Promise<string> {
  let real: string;
  try {
    real = await realpath(path.resolve(root, directory));
  } catch {
    throw new Error(`The directory "${directory}" does not exist in the project.`);
  }
  if (!isInside(root, real)) {
    throw new Error(
      `The directory "${directory}" is outside the project. Pass a folder inside it, relative to the project root.`,
    );
  }
  if (!(await stat(real)).isDirectory()) {
    throw new Error(`"${directory}" is a file. Pass the folder to scan, and the files as \`patterns\`.`);
  }
  return real;
}

/** Resolves and validates workspace scan options from tool arguments against the server root. */
export async function resolveWorkspaceOptions(config: ServerConfig, args: ScanArguments) {
  if (args.framework !== undefined && args.frameworks !== undefined) {
    throw new Error('Pass either `framework` (one runner) or `frameworks` (a list of runners), not both.');
  }
  args.patterns?.forEach(checkPattern);
  const root = args.directory === undefined ? config.root : await directoryIn(config.root, args.directory);
  const frameworks =
    args.frameworks !== undefined
      ? [...new Set(args.frameworks)]
      : args.framework !== undefined
        ? [args.framework]
        : config.framework !== null
          ? [config.framework]
          : undefined;
  const patterns = args.patterns ?? (config.patterns.length > 0 ? config.patterns : undefined);
  return {
    root,
    frameworks,
    patterns,
    expandCases: args.expandCases,
    testPackages: args.testPackages,
    assertionHelpers: args.assertionHelpers,
  };
}

/** Verifies every scanned file path resolves inside the server's configured project root, deduplicating paths first. */
export async function assertFilesInside(
  projectRoot: string,
  scanRoot: string,
  files: Iterable<string>,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const unique = new Set<string>();
  for (const file of files) {
    unique.add(path.resolve(scanRoot, file));
  }
  await Promise.all(
    [...unique].map(async (named) => {
      signal?.throwIfAborted();
      // Missing dependencies already have scan diagnostics; no code from them can be in the answer.
      const real = await realpath(named).catch(() => named);
      if (!isInside(projectRoot, real)) {
        throw new Error(
          'The scan reaches a file outside the project, through a link or an import. ' +
            'Pass patterns for files and dependencies inside the project, or start the server at their shared parent.',
        );
      }
    }),
  );
}

/** Collects every test file, runner config (with extended configs) and test dependency in a workspace scan. */
export function workspaceFiles(workspace: WorkspaceInventory): Set<string> {
  return new Set(
    workspace.inventories.flatMap((inventory) => [
      ...inventory.files.map((file) => file.relativeFilePath),
      ...inventory.configs.flatMap((file) => [file.relativeFilePath, ...file.extends]),
      ...inventory.tests.flatMap((test) => test.dependencies),
    ]),
  );
}

/** Scans every discovered runner (or the explicit `framework` / `frameworks`) inside the server root, with short-TTL caching. */
export async function scanWorkspaceProject(
  config: ServerConfig,
  args: ScanArguments,
  signal?: AbortSignal,
): Promise<WorkspaceInventory> {
  const options = await resolveWorkspaceOptions(config, args);
  const fingerprint = await workspaceFingerprint(options.root, signal);
  const key = stableKey({ projectRoot: config.root, options, fingerprint });
  const cached = scanCache.get(key, Date.now());
  if (cached !== undefined) return cached;
  const workspace = await scanWorkspace({ ...options, signal });
  await assertFilesInside(config.root, options.root, workspaceFiles(workspace), signal);
  scanCache.set(key, workspace, Date.now());
  return workspace;
}
