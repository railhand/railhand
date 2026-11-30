import { join } from 'node:path';
import type { Attachment, ExpectedStatus, PartState, QuestionRound, StoryState } from '@railhand/core-api';
import { nowIso, permanent, type Env } from './env.ts';
import { fingerprint } from './doc-cache.ts';
import { readRaw, writeBytes, writeText, writeTextIfMissing } from './files.ts';
import { removeFrontMatterKey } from './front-matter.ts';
import { checkedKey, requireStoryDir } from './keys.ts';
import { STORY_FILE } from './person-files.ts';
import { renderRound, roundFileName } from './questions.ts';
import type { MarkdownStateStore } from './state-store.ts';
import { latestRound } from './state-store.ts';
import { nextAction, renderStatus } from './status.ts';
import { refreshLinks, updateSubTask } from './subtasks.ts';

/** Writes the internal state name into `status.md` or the sub-task file (AC-1110.2). */
export async function setStatus(env: Env, state: MarkdownStateStore, key: string, target: StoryState | PartState): Promise<ExpectedStatus> {
  const parsed = checkedKey(env, key);
  const dir = await requireStoryDir(env, key);
  if (parsed.part !== undefined) {
    await updateSubTask(env, key, { state: target });
    await env.overview.refresh();
    return { status: target };
  }
  const record = await state.load(key);
  const owner = record?.owner ?? env.config.owner;
  const shown = { key, state: target as StoryState, history: record?.history ?? [] };
  const next = nextAction({ state: shown.state, owner }, await latestRound(dir));
  await writeText(env.ctx, join(dir, 'status.md'), renderStatus(shown, nowIso(env), next));
  await env.overview.refresh();
  return { status: target };
}

/** Writes `questions/round-NN.md`. An existing round file is never changed (AC-1103.1). */
export async function postQuestions(env: Env, key: string, round: QuestionRound): Promise<void> {
  const dir = await requireStoryDir(env, key);
  const file = join(dir, 'questions', roundFileName(round.round));
  await writeTextIfMissing(env.ctx, file, renderRound(key, round, nowIso(env)));
  await env.overview.refresh();
}

function checkedName(env: Env, name: string): string {
  if (name === '' || name === '.' || name === '..' || /[\\/\0]/.test(name) || name.length > 200) {
    throw permanent(env, `"${name}" is not a valid attachment name. Use a plain file name.`, { name });
  }
  return name;
}

/** Stores files in `files/` (story) or `subtasks/<KEY>/` (sub-task). The same name replaces the old file (AC-1106.2). */
export async function attach(env: Env, key: string, files: Attachment[]): Promise<void> {
  const parsed = checkedKey(env, key);
  const dir = await requireStoryDir(env, key);
  const target = parsed.part === undefined ? join(dir, 'files') : join(dir, 'subtasks', key);
  for (const file of files) {
    const path = join(target, checkedName(env, file.name));
    if (typeof file.content === 'string') await writeText(env.ctx, path, file.content);
    else await writeBytes(env.ctx, path, file.content);
  }
  if (parsed.part !== undefined) await refreshLinks(env, key).catch(() => undefined);
}

/** Removes the `request` line from `story.md` and keeps every other byte (AC-1107.1). */
export async function clearRequest(env: Env, state: MarkdownStateStore, key: string): Promise<void> {
  const dir = await requireStoryDir(env, key);
  const path = join(dir, STORY_FILE);
  const raw = await readRaw(path);
  if (raw === undefined) return;
  const cleaned = removeFrontMatterKey(raw, 'request');
  if (cleaned === raw) return;
  await writeBytes(env.ctx, path, cleaned);
  env.cache.forget(path);
  const print = await fingerprint(path);
  if (print === undefined) return;
  await state.update(key, (stored) => ({
    ...stored,
    handled: {
      ...stored.handled,
      fileHashes: { ...stored.handled.fileHashes, [STORY_FILE]: print.hash },
      fileMtimes: { ...stored.handled.fileMtimes, [STORY_FILE]: print.mtimeMs },
    },
  }));
  await env.overview.refresh();
}
