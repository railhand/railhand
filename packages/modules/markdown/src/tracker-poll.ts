import { rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { StoryRecord } from '@railhand/core-api';
import type { Env } from './env.ts';
import { fingerprint } from './doc-cache.ts';
import { listNames, statOrUndefined } from './files.ts';
import { parseKey } from './layout.ts';
import { isEmptyStory, personFiles, problemOf } from './person-files.ts';
import type { MarkdownStateStore } from './state-store.ts';
import { checkInbox } from './tracker-starts.ts';

const DAY_MS = 86_400_000;

/** Checks one person file against `state.json`. Returns true when it changed. */
async function checkFile(env: Env, dir: string, rel: string, record: StoryRecord | undefined, handled: Handled): Promise<boolean> {
  const abs = join(dir, rel);
  const info = await statOrUndefined(abs);
  if (info === undefined) return false;
  if (record !== undefined && record.handled.fileMtimes?.[rel] === info.mtimeMs) return false;
  const print = await fingerprint(abs);
  if (print === undefined) return false;
  handled.mtimes[rel] = print.mtimeMs;
  handled.hashes[rel] = print.hash;
  handled.dirty = true;
  if (record?.handled.fileHashes[rel] === print.hash) return false;
  // The file is new or changed, so it is parsed now (AC-1107.2).
  const location = env.layout.rel(abs);
  const reason = problemOf(rel, await env.cache.load(abs));
  if (reason === undefined) env.attention.resolve(location);
  else if (env.attention.report(location, reason)) env.ctx.logger.warn('A person file cannot be used', { file: location, reason });
  return true;
}

interface Handled {
  hashes: Record<string, string>;
  mtimes: Record<string, number>;
  dirty: boolean;
}

/** Looks at the person files of one story. Returns true when one is new, changed or removed. */
async function checkStory(env: Env, state: MarkdownStateStore, key: string): Promise<boolean> {
  const dir = env.layout.storyDir(key);
  if (await isEmptyStory(dir)) return false;
  const record = await state.load(key).catch((error: unknown) => {
    env.ctx.logger.warn('Cannot read state.json', { story: key, error: String(error) });
    return undefined;
  });
  const handled: Handled = { hashes: { ...record?.handled.fileHashes }, mtimes: { ...record?.handled.fileMtimes }, dirty: false };
  const files = await personFiles(dir);
  let changed = record === undefined;
  for (const rel of files) changed = (await checkFile(env, dir, rel, record, handled)) || changed;
  const gone = Object.keys(handled.hashes).filter((rel) => !files.includes(rel));
  if (gone.length > 0) {
    handled.hashes = Object.fromEntries(Object.entries(handled.hashes).filter(([rel]) => !gone.includes(rel)));
    handled.mtimes = Object.fromEntries(Object.entries(handled.mtimes).filter(([rel]) => !gone.includes(rel)));
    handled.dirty = true;
    changed = true;
    for (const rel of gone) env.attention.resolve(env.layout.rel(join(dir, rel)));
  }
  if (record !== undefined && handled.dirty) {
    await state.update(key, (stored) => ({ ...stored, handled: { ...stored.handled, fileHashes: handled.hashes, fileMtimes: handled.mtimes } }));
  }
  return changed;
}

/** When a story ended: the time of the last history entry that reached the final state. */
async function endedAt(env: Env, key: string, record: StoryRecord): Promise<number> {
  const entry = [...record.history].reverse().find((item) => item.to === record.state);
  if (entry !== undefined) return Date.parse(entry.time);
  return (await stat(join(env.layout.storyDir(key), 'state.json'))).mtimeMs;
}

/** Moves finished stories to `archive/` after `archiveAfterDays` (AC-1109.1). */
async function archiveFinished(env: Env, state: MarkdownStateStore, key: string): Promise<boolean> {
  const record = await state.load(key).catch(() => undefined);
  if (record?.state !== 'DONE' && record?.state !== 'CANCELLED') return false;
  const age = env.ctx.clock.now().getTime() - (await endedAt(env, key, record));
  if (age <= env.config.archiveAfterDays * DAY_MS) return false;
  const target = join(env.layout.archive, key);
  if ((await statOrUndefined(target)) !== undefined) {
    env.ctx.logger.warn('Cannot archive a story, the archive folder exists', { story: key });
    return false;
  }
  try {
    await rename(env.layout.storyDir(key), target);
  } catch (error) {
    env.ctx.logger.warn('Cannot archive a story now, it is tried again at the next poll', { story: key, error: String(error) });
    return false;
  }
  env.attention.resolve(`stories/${key}/`, true);
  env.ctx.logger.info('Story archived', { story: key });
  return true;
}

/**
 * One poll (the implementation of `listChanged`): finds the stories with a new, changed or removed person file,
 * archives finished stories and notes the inbox files that cannot be used. It never throws for the content of a person
 * file (AC-1107.3).
 */
export async function pollStories(env: Env, state: MarkdownStateStore): Promise<string[]> {
  await env.attention.load();
  const before = JSON.stringify(env.attention.problems);
  // An inbox entry that cannot be read, for example a folder with the ending .md, must not stop the changes of the stories.
  await checkInbox(env).catch((error: unknown) => {
    env.ctx.logger.warn('The inbox cannot be checked', { error: String(error) });
  });
  const changed: string[] = [];
  let moved = false;
  for (const key of await listNames(env.layout.stories)) {
    const parsed = parseKey(key);
    if (parsed === undefined || parsed.part !== undefined) continue;
    if (await archiveFinished(env, state, key)) {
      moved = true;
      continue;
    }
    if (await checkStory(env, state, key)) changed.push(key);
  }
  if (moved || changed.length > 0 || JSON.stringify(env.attention.problems) !== before) await env.overview.refresh();
  return changed;
}
