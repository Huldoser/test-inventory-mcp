import { diffWorkspaceGit as coreDiffWorkspaceGit, type WorkspaceGitDiffResult } from 'test-inventory';
import {
  DEFAULT_CACHE_LIMIT,
  DEFAULT_CACHE_TTL_MS,
  hasUncommittedChanges,
  resolveGitRef,
  stableKey,
  TtlLruCache,
  workspaceFingerprint,
} from './cache.ts';
import { resolveWorkspaceOptions, scanWorkspaceProject, type ScanArguments, type ServerConfig } from './project.ts';

export type { WorkspaceGitDiffResult };

export interface WorkspaceGitDiffOutcome extends WorkspaceGitDiffResult {
  includesWorkingTree: boolean;
  hasUncommittedChanges: boolean;
}

const gitDiffCache = new TtlLruCache<WorkspaceGitDiffResult>(DEFAULT_CACHE_LIMIT, DEFAULT_CACHE_TTL_MS);

/** Clears the in-memory git diff cache. */
export function clearGitDiffCache(): void {
  gitDiffCache.clear();
}

function formatGitDiffError(error: unknown): Error {
  const message = (error as Error).message
    .replaceAll('options.baseRef', '`baseRef`')
    .replaceAll('options.headRef', '`headRef`')
    .replaceAll('options.frameworks', '`frameworks`')
    .replaceAll('options.framework', '`framework`')
    .replaceAll('use diffInventories()', 'pass `before` and `after` to diff_tests');
  return new Error(message);
}

/**
 * Compares workspace scans between `baseRef` and either `headRef` or the live working tree (`headRef` omitted or
 * `"WORKTREE"`), verifying project boundary containment across the full working tree and caching recent results.
 */
export async function diffWorkspaceGit(
  config: ServerConfig,
  baseRef: string,
  headRef: string | undefined,
  args: ScanArguments,
  signal?: AbortSignal,
): Promise<WorkspaceGitDiffOutcome> {
  const workspaceOptions = await resolveWorkspaceOptions(config, args);
  const effectiveHeadRef = headRef === 'WORKTREE' ? undefined : headRef;
  const includesWorkingTree = effectiveHeadRef === undefined;
  const [fingerprint, baseOid, headOid] = await Promise.all([
    workspaceFingerprint(workspaceOptions.root, signal),
    resolveGitRef(workspaceOptions.root, baseRef, signal),
    includesWorkingTree ? Promise.resolve(null) : resolveGitRef(workspaceOptions.root, effectiveHeadRef, signal),
  ]);
  const key = stableKey({
    projectRoot: config.root,
    workspaceOptions,
    baseRef,
    baseOid,
    effectiveHeadRef: effectiveHeadRef ?? null,
    headOid,
    fingerprint: includesWorkingTree ? fingerprint : null,
  });
  const cached = gitDiffCache.get(key, Date.now());
  if (cached !== undefined) {
    const dirty = includesWorkingTree ? false : await hasUncommittedChanges(workspaceOptions.root, signal);
    return { ...cached, includesWorkingTree, hasUncommittedChanges: dirty };
  }
  try {
    const result = await coreDiffWorkspaceGit({ ...workspaceOptions, baseRef, headRef: effectiveHeadRef, signal });
    if (includesWorkingTree) {
      // Verify every test file, runner config and dependency in the working tree, including unchanged tests and configs.
      await scanWorkspaceProject(config, args, signal);
    }
    gitDiffCache.set(key, result, Date.now());
    const dirty = includesWorkingTree ? false : await hasUncommittedChanges(workspaceOptions.root, signal);
    return { ...result, includesWorkingTree, hasUncommittedChanges: dirty };
  } catch (error) {
    if (signal?.aborted) throw error;
    throw formatGitDiffError(error);
  }
}
