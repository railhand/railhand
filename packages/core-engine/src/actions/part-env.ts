import { OrchError, parseRepoRef } from '@railhand/core-api';
import type { CodeHost, PartRecord, RepoRef, StoryRecord } from '@railhand/core-api';
import type { ExecContext } from './context.ts';
import { subTaskKeyOf } from '../workflow/ids.ts';

/** Everything an action needs about one part: the records, the repository, the code host and the folders. */
export interface PartEnv {
  record: StoryRecord;
  part: PartRecord;
  /** The sub-task key. */
  subTaskKey: string;
  subTaskDir: string;
  checkoutDir: string;
  repository: string;
  repo: RepoRef;
  host: CodeHost;
}

/** The part of a story record. A missing part is a permanent error. */
export function findPart(record: StoryRecord, partNumber: number): PartRecord {
  const part = record.parts.find((entry) => entry.number === partNumber);
  if (part === undefined) throw new OrchError('permanent', `Story ${record.key} has no part ${String(partNumber)}`, { system: 'state' });
  return part;
}

/** The repository of a story as a `RepoRef` and its code host. */
export function repoOf(ctx: ExecContext, record: StoryRecord): { repository: string; repo: RepoRef; host: CodeHost } {
  const { repository } = record;
  const repo = repository === undefined ? undefined : parseRepoRef(repository);
  if (repository === undefined || repo === undefined) throw new OrchError('permanent', `Story ${record.key} has no target repository`, { system: 'code-host' });
  const host = ctx.ports.codeHost?.(repo.hostId);
  if (host === undefined) throw new OrchError('permanent', `No code host with the ID ${repo.hostId} is configured`, { system: 'code-host' });
  return { repository, repo, host };
}

/** Loads the story and makes the environment of one part. */
export async function partEnv(ctx: ExecContext, storyKey: string, partNumber: number): Promise<PartEnv> {
  const record = await ctx.load(storyKey);
  const part = findPart(record, partNumber);
  const subTaskKey = subTaskKeyOf(storyKey, part);
  return {
    record,
    part,
    subTaskKey,
    subTaskDir: ctx.paths.subTaskDir(storyKey, subTaskKey),
    checkoutDir: ctx.paths.checkoutDir(subTaskKey),
    ...repoOf(ctx, record),
  };
}
