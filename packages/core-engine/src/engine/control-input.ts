import { lstat } from 'node:fs/promises';
import { OrchError } from '@railhand/core-api';
import type { RunMode } from '@railhand/core-api';

/** What `addIssue` was asked to add. */
export type IssueTarget =
  | { kind: 'review'; url: string }
  | { kind: 'file'; path: string }
  | { kind: 'key'; key: string };

const MAX_INPUT = 2000;
/** The most bytes of a story file that the page may add. */
const MAX_STORY_FILE_BYTES = 1_048_576;
const KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;
const KEY_IN_URL = /(?:^|[/=?&])([A-Za-z][A-Za-z0-9_]*-\d+)(?=$|[/?&#])/;

/** A refusal with a plain message for the person at the page. */
export function plainError(message: string): OrchError {
  return new OrchError('permanent', message, { system: 'control' });
}

function keyOfUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return KEY_IN_URL.exec(`${parsed.pathname}${parsed.search}`)?.[1];
  } catch {
    return undefined;
  }
}

/**
 * Reads the input of the form "Add issue": an issue key, an issue URL, a pull request URL or the path of a story file.
 * A story file path is allowed only in local mode, because the file is read from the disk of the orchestrator. It must end with `.md`.
 */
export function parseIssueInput(raw: string, isPullRequestUrl: (url: string) => boolean, mode: RunMode): IssueTarget {
  const input = raw.trim();
  if (input === '') throw plainError('Enter an issue key, an issue URL, a story file path or a pull request URL');
  if (input.length > MAX_INPUT) throw plainError('The input is too long');
  if (/[\r\n]/.test(input)) throw plainError('Enter one line');
  if (/^https?:\/\//i.test(input)) {
    if (isPullRequestUrl(input)) return { kind: 'review', url: input };
    const key = keyOfUrl(input);
    if (key === undefined) throw plainError('The URL is not a pull request of a known code host and it has no issue key');
    return { kind: 'key', key };
  }
  if (KEY.test(input)) return { kind: 'key', key: input };
  if (mode !== 'local') throw plainError('A story file path is allowed only in local mode. Enter an issue key, an issue URL or a pull request URL');
  if (!/\.md$/i.test(input)) throw plainError('Enter an issue key, an issue URL, a pull request URL or the path of a story file that ends with .md');
  return { kind: 'file', path: input };
}

/** Checks the file of a story path: a regular file (no link, no folder) of at most 1 MB. */
export async function checkStoryFile(path: string): Promise<void> {
  const entry = await lstat(path).catch(() => undefined);
  if (entry?.isFile() !== true) throw plainError('The story file is missing or is not a regular file');
  if (entry.size > MAX_STORY_FILE_BYTES) throw plainError('The story file is larger than 1 MB');
}
