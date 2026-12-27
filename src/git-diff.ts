import { diffWorkspaceGit as coreDiffWorkspaceGit, type WorkspaceGitDiffResult } from 'test-inventory';
import {
  CheckedCache,
  environmentFingerprint,
  hasUncommittedChanges,
  resolveGitRef,
  resolveStagedTree,
  stableKey,
  workspaceFingerprint,
} from './cache.ts';
import {
  resolveWorkspaceOptions,
  scanWorkspaceProject,
  workspaceFiles,
  type ScanArguments,
  type ServerConfig,
} from './project.ts';

export type { WorkspaceGitDiffResult };

export interface GitDiffArguments extends ScanArguments {
  staged?: boolean;
}

export interface WorkspaceGitDiffOutcome extends WorkspaceGitDiffResult {
  includesWorkingTree: boolean;
  /** Whether a comparison with the commit `headRef` left out edits in the working tree. */
  hasUncommittedChanges: boolean;
}

const gitDiffCache = new CheckedCache<WorkspaceGitDiffResult>();

/** Clears the in-memory git diff cache. */
export function clearGitDiffCache(): void {
  gitDiffCache.clear();
}

function formatGitDiffError(error: unknown): Error {
  const message = (error as Error).message
    .replaceAll('options.baseRef', '`baseRef`')
    .replaceAll('options.headRef', '`headRef`')
    .replaceAll('options.staged', '`staged`')
    .replaceAll('options.frameworks', '`frameworks`')
    .replaceAll('options.framework', '`framework`')
    .replaceAll('use diffInventories()', 'pass `before` and `after` to diff_tests');
  return new Error(message);
}

/**
 * Compares workspace scans between `baseRef` and `headRef`, the staged files (`staged: true`), or the live working tree
 * (`headRef` omitted or `"WORKTREE"`), verifying project boundary containment across the full working tree and caching
 * recent results.
 */
export async function diffWorkspaceGit(
  config: ServerConfig,
  baseRef: string,
  headRef: string | undefined,
  args: GitDiffArguments,
  signal?: AbortSignal,
): Promise<WorkspaceGitDiffOutcome> {
  const { staged = false, ...scanArgs } = args;
  const workspaceOptions = await resolveWorkspaceOptions(config, scanArgs);
  const { root } = workspaceOptions;
  const headCommitRef = headRef === 'WORKTREE' ? undefined : headRef;
  const includesWorkingTree = !staged && headCommitRef === undefined;
  // What the second side of the comparison is now. The tree is null while a merge has conflicts, which git diffs refuse.
  const [baseOid, head, dirty] = await Promise.all([
    resolveGitRef(root, baseRef, signal),
    includesWorkingTree
      ? workspaceFingerprint(root, signal)
      : Promise.all([
          staged ? resolveStagedTree(root, signal) : resolveGitRef(root, headCommitRef as string, signal),
          environmentFingerprint(root, signal),
        ]),
    headCommitRef === undefined ? false : hasUncommittedChanges(root, signal),
  ]);
  const key = stableKey({ projectRoot: config.root, workspaceOptions, baseRef, baseOid, headCommitRef, staged, head });
  const cached = await gitDiffCache.get(key, signal);
  if (cached !== undefined) return { ...cached, includesWorkingTree, hasUncommittedChanges: dirty };

  try {
    const startedAt = Date.now();
    const result = await coreDiffWorkspaceGit({ ...workspaceOptions, baseRef, headRef: headCommitRef, staged, signal });
    // The diff names only the files of changed tests, so the boundary is checked on a scan of the working tree, which
    // includes unchanged tests and configs. It is the scan the other tools use, so usually one of them has cached it.
    const files = includesWorkingTree ? workspaceFiles(root, await scanWorkspaceProject(config, scanArgs, signal)) : [];
    await gitDiffCache.set(key, result, files, startedAt, signal);
    return { ...result, includesWorkingTree, hasUncommittedChanges: dirty };
  } catch (error) {
    if (signal?.aborted) throw error;
    throw formatGitDiffError(error);
  }
}
