import { parseRepoRef } from '@railhand/core-api';
import type { StoryRecord } from '@railhand/core-api';
import { sourceDirOf } from '../knowledge/kinds.ts';
import { isDir } from '../platform/files.ts';
import { cloneKey } from '../repos/clones.ts';
import type { ExecContext } from './context.ts';

/**
 * The knowledge source clone of the target repository (AC-501.3), where the agent of a story or plan unit reads the code.
 * The knowledge step makes it, but a story that passed that step has none after an update of Railhand or after a change of
 * `repositories.roots`, so a missing clone is synced here (AC-808.7). A failed sync fails the unit. `undefined` without a repository.
 */
export async function sourceCloneOf(ctx: ExecContext, record: StoryRecord, signal: AbortSignal | undefined): Promise<string | undefined> {
  const { repository } = record;
  if (repository === undefined) return undefined;
  const ref = parseRepoRef(repository);
  if (ref === undefined) return undefined;
  const source = sourceDirOf(ctx.paths.checkoutsDir, cloneKey(ref));
  if (!(await isDir(source))) await ctx.services.knowledge.ensureSource?.(repository, signal);
  return (await isDir(source)) ? source : undefined;
}
