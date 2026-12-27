import { existsSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  buildAuditReport,
  scanWorkspace,
  type AuditReport,
  type Framework,
  type PackageManager,
  type WorkspaceInventory,
} from 'test-inventory';
import { CheckedCache, stableKey, workspaceFingerprint } from './cache.ts';

/** What the server was started with. Tools scan inside `root` only. */
export interface ServerConfig {
  /** The project, as a real path. */
  root: string;
  /** Used when a tool call gives none; null when the start command named none, for every runner detected in the folder. */
  framework: Framework | null;
  /** Used when a tool call gives none; without them, the configs choose the test files. */
  patterns: string[];
  /** False when neither `--root` nor `$CLAUDE_PROJECT_DIR` named `root`, so a folder the client has open replaces it. */
  explicitRoot?: boolean;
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

export interface ResolvedWorkspaceOptions {
  root: string;
  frameworks: Framework[] | undefined;
  patterns: string[] | undefined;
  expandCases: boolean | undefined;
  testPackages: string[] | undefined;
  assertionHelpers: string[] | undefined;
}

const LOCKFILE_MANAGERS: readonly (readonly [string, PackageManager])[] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
];

const scanCache = new CheckedCache<WorkspaceInventory>();

/** Clears the in-memory workspace scan cache. */
export function clearScanCache(): void {
  scanCache.clear();
}

/** Containment by path components, including a filesystem root and Windows drive roots. */
export function isInside(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** Detects the project's package manager from lockfiles walking from `scanRoot` up to `projectRoot`. */
export function detectPackageManager(projectRoot: string, scanRoot: string): PackageManager {
  let current = scanRoot;
  for (;;) {
    for (const [lockfile, manager] of LOCKFILE_MANAGERS) {
      if (existsSync(path.join(current, lockfile))) return manager;
    }
    const parent = path.dirname(current);
    if (current === projectRoot || parent === current || !isInside(projectRoot, parent)) return 'npm';
    current = parent;
  }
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
  const real = await resolveScanRoot(root, directory);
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

/** Resolves `directory` inside `projectRoot`, or returns `projectRoot` when `directory` is omitted. */
export async function resolveScanRoot(projectRoot: string, directory: string | undefined): Promise<string> {
  return directory === undefined ? projectRoot : directoryIn(projectRoot, directory);
}

/** Resolves and validates workspace scan options from tool arguments against the server root. */
export async function resolveWorkspaceOptions(
  config: ServerConfig,
  args: ScanArguments,
): Promise<ResolvedWorkspaceOptions> {
  if (args.framework !== undefined && args.frameworks !== undefined) {
    throw new Error('Pass either `framework` (one runner) or `frameworks` (a list of runners), not both.');
  }
  args.patterns?.forEach(checkPattern);
  const root = await resolveScanRoot(config.root, args.directory);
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

/** Every test file, runner config (with those it extends) and test dependency of a scan of `scanRoot`, as full paths. */
export function workspaceFiles(scanRoot: string, workspace: WorkspaceInventory): string[] {
  const files = new Set(
    workspace.inventories.flatMap((inventory) => [
      ...inventory.files.map((file) => file.relativeFilePath),
      ...inventory.configs.flatMap((file) => [file.relativeFilePath, ...file.extends]),
      ...inventory.tests.flatMap((test) => test.dependencies),
    ]),
  );
  return [...files].map((file) => path.resolve(scanRoot, file));
}

async function scanResolvedWorkspace(
  projectRoot: string,
  options: ResolvedWorkspaceOptions,
  signal?: AbortSignal,
): Promise<WorkspaceInventory> {
  const fingerprint = await workspaceFingerprint(options.root, signal);
  const key = stableKey({ projectRoot, options, fingerprint });
  const cached = await scanCache.get(key, signal);
  if (cached !== undefined) return cached;
  const startedAt = Date.now();
  const workspace = await scanWorkspace({ ...options, signal });
  const files = workspaceFiles(options.root, workspace);
  await assertFilesInside(projectRoot, options.root, files, signal);
  await scanCache.set(key, workspace, files, startedAt, signal);
  return workspace;
}

/** Scans every discovered runner (or the explicit `framework` / `frameworks`) inside the server root, with TTL caching. */
export async function scanWorkspaceProject(
  config: ServerConfig,
  args: ScanArguments,
  signal?: AbortSignal,
): Promise<WorkspaceInventory> {
  const options = await resolveWorkspaceOptions(config, args);
  return scanResolvedWorkspace(config.root, options, signal);
}

/** Builds a root-contained `AuditReport` reusing the cached workspace scan and skipping disk search when patterns apply. */
export async function auditWorkspaceProject(
  config: ServerConfig,
  args: ScanArguments,
  signal?: AbortSignal,
): Promise<{ workspace: WorkspaceInventory; report: AuditReport }> {
  const options = await resolveWorkspaceOptions(config, args);
  const workspace = await scanResolvedWorkspace(config.root, options, signal);
  const report = buildAuditReport(workspace, options.patterns === undefined ? options.root : undefined);
  await assertFilesInside(
    config.root,
    options.root,
    [
      ...report.findings.uncollectedFiles.map((file) => file.relativeFilePath),
      ...report.findings.unknownFiles.map((file) => file.relativeFilePath),
    ],
    signal,
  );
  return { workspace, report };
}
