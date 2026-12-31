import { join } from 'node:path';
import type { Loaded } from './doc-cache.ts';
import type { Env } from './env.ts';
import { listNames, statOrUndefined } from './files.ts';
import { checkReviewFile, checkRoundFile, checkStoryFile, isDraft } from './story-file.ts';

export const STORY_FILE = 'story.md';
export const REVIEW_FILE = 'spec-review.md';

/**
 * True for a story folder without `story.md` and without `state.json`. It holds no story.
 * It stays when the process stops between the making of the folder and the move of the inbox file (`acceptStart`).
 */
export async function isEmptyStory(dir: string): Promise<boolean> {
  return (await statOrUndefined(join(dir, STORY_FILE))) === undefined && (await statOrUndefined(join(dir, 'state.json'))) === undefined;
}

/** The files that a person writes in a story folder, as paths relative to the folder (AC-1107.2). */
export async function personFiles(dir: string): Promise<string[]> {
  const names = await listNames(dir);
  const files = names.filter((name) => name === STORY_FILE || name === REVIEW_FILE);
  const rounds = (await listNames(join(dir, 'questions'))).filter((name) => /^round-\d+\.md$/.test(name));
  return [...files, ...rounds.map((name) => `questions/${name}`)];
}

/** Says why a person file cannot be used, or returns undefined when it is fine. */
export function problemOf(rel: string, loaded: Loaded): string | undefined {
  if (loaded.kind === 'missing') return undefined;
  if (loaded.kind === 'invalid') return loaded.reason;
  if (rel === STORY_FILE) {
    const checked = checkStoryFile(loaded.doc);
    return checked.ok ? undefined : checked.reason;
  }
  if (rel === REVIEW_FILE) {
    const checked = checkReviewFile(loaded.doc);
    return 'reason' in checked ? checked.reason : undefined;
  }
  return checkRoundFile(loaded.doc);
}

/**
 * Reads the inbox files and the person files of the stories, and gives `<path>: <reason>` for each one that cannot be used.
 * It writes nothing, so it also shows a file that no poll has seen yet (`railhand doctor`).
 */
export async function brokenFiles(env: Env, inbox: string[], stories: string[]): Promise<string[]> {
  // An inbox file is checked as a story file.
  const files = inbox.map((name) => ({ path: join(env.layout.inbox, name), rel: STORY_FILE, inInbox: true }));
  for (const key of stories) {
    const dir = env.layout.storyDir(key);
    for (const rel of await personFiles(dir)) files.push({ path: join(dir, rel), rel, inInbox: false });
  }
  const broken: string[] = [];
  for (const { path, rel, inInbox } of files) {
    const loaded = await env.cache.load(path);
    if (inInbox && loaded.kind === 'ok' && isDraft(loaded.doc)) continue;
    const reason = problemOf(rel, loaded);
    if (reason !== undefined) broken.push(`${env.layout.rel(path)}: ${reason}`);
  }
  return broken;
}
