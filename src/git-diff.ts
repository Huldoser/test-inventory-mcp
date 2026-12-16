import {
  diffGit as coreDiffGit,
  diffWorkspaceGit as coreDiffWorkspaceGit,
  type GitDiffResult,
  type WorkspaceGitDiffResult,
} from 'test-inventory';
import {
  assertFilesInside,
  resolveScanOptions,
  resolveWorkspaceOptions,
  type ScanArguments,
  type ServerConfig,
  type WorkspaceArguments,
} from './project.ts';

export type { GitDiffResult, WorkspaceGitDiffResult };

function formatGitDiffError(error: unknown): Error {
  const message = (error as Error).message
    .replaceAll('options.baseRef', '`baseRef`')
    .replaceAll('options.headRef', '`headRef`')
    .replaceAll('options.frameworks', '`frameworks`')
    .replaceAll('options.framework', '`framework`')
    .replaceAll('diffInventories()', 'diff_inventories');
  return new Error(message);
}

/** Compares test inventories between `baseRef` and either `headRef` or the current working tree, without writing inside the project. */
export async function diffGit(
  config: ServerConfig,
  baseRef: string,
  headRef: string | undefined,
  args: ScanArguments,
  signal?: AbortSignal,
): Promise<GitDiffResult> {
  const scanOptions = await resolveScanOptions(config, args);
  try {
    const result = await coreDiffGit({ ...scanOptions, baseRef, headRef, signal });
    if (result.headCommit === null) {
      const files = new Set(
        result.diff.changes.flatMap((change) =>
          change.after ? [change.after.relativeFilePath, ...change.after.dependencies] : [],
        ),
      );
      await assertFilesInside(config.root, scanOptions.root, files, signal);
    }
    return result;
  } catch (error) {
    if (signal?.aborted) throw error;
    throw formatGitDiffError(error);
  }
}

/** Compares multi-runner workspace scans between `baseRef` and either `headRef` or the current working tree. */
export async function diffWorkspaceGit(
  config: ServerConfig,
  baseRef: string,
  headRef: string | undefined,
  args: WorkspaceArguments,
  signal?: AbortSignal,
): Promise<WorkspaceGitDiffResult> {
  const workspaceOptions = await resolveWorkspaceOptions(config, args);
  try {
    const result = await coreDiffWorkspaceGit({ ...workspaceOptions, baseRef, headRef, signal });
    if (result.headCommit === null) {
      const files = new Set(
        result.diff.diffs.flatMap((entry) =>
          entry.changes.flatMap((change) =>
            change.after ? [change.after.relativeFilePath, ...change.after.dependencies] : [],
          ),
        ),
      );
      await assertFilesInside(config.root, workspaceOptions.root, files, signal);
    }
    return result;
  } catch (error) {
    if (signal?.aborted) throw error;
    throw formatGitDiffError(error);
  }
}
