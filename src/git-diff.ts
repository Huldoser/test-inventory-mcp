import { diffGit as coreDiffGit, type GitDiffResult } from 'test-inventory';
import { assertFilesInside, resolveScanOptions, type ScanArguments, type ServerConfig } from './project.ts';

export type { GitDiffResult };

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
    const message = (error as Error).message
      .replaceAll('options.baseRef', '`baseRef`')
      .replaceAll('options.headRef', '`headRef`')
      .replaceAll('options.framework', '`framework`')
      .replaceAll('diffInventories()', 'diff_inventories');
    throw new Error(message);
  }
}
