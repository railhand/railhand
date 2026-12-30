import { join } from 'node:path';
import type { Loaded } from './doc-cache.ts';
import { listNames, statOrUndefined } from './files.ts';
import { checkReviewFile, checkRoundFile, checkStoryFile } from './story-file.ts';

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
