import { readdir } from 'node:fs/promises';
import { errorMessage } from '@railhand/core-api';
import type { Clock, StoryRecord } from '@railhand/core-api';
import type { Logger } from '../log/logger.ts';
import type { Masker } from '../log/mask.ts';
import { RunLog } from '../log/run-log.ts';
import { safeSegment, workPaths } from './layout.ts';
import { endTime, isFinished } from './retention.ts';
import { cleanStoryFolder } from './story-archive.ts';
import type { ArchiveOptions, CleanResult } from './story-archive.ts';
import { hasWork, scanStoryFolder } from './story-scan.ts';
import type { StoryScan } from './story-scan.ts';
import { refused } from './story-unpack.ts';

const DAY_MS = 86_400_000;
/** The most stories of one automatic run (AC-816.8). */
const RUN_LIMIT = 5;
/** When a story that is not finished is read again. */
const RECHECK_MS = 3_600_000;
/** The start of the folder name of the command `knowledge refresh`. Such a folder has no story record (AC-816.9). */
const COMMAND_PREFIX = 'knowledge-';

/** What the cleanup of finished stories needs. */
export interface StoryCleanupDeps {
  workDir: string;
  /** `cleanup.enabled`. */
  enabled: boolean;
  /** `cleanup.afterDays`. */
  afterDays: number;
  clock: Clock;
  masker: Masker;
  loadRecord(key: string): Promise<StoryRecord | undefined>;
  /** The keys of the stories with a running unit. */
  runningStories(): Iterable<string>;
  logger: Pick<Logger, 'warn'>;
  /** The stop signal of the process. */
  signal?: AbortSignal;
  /** Test seams of the archive step. */
  archive?: ArchiveOptions;
}

/** One cleaned story folder. */
export interface CleanedStory extends CleanResult {
  key: string;
}

/** A story folder that the manual cleanup could not clean. */
export interface CleanupFailure {
  key: string;
  message: string;
}

/** The cleanup of finished stories (FR-816). The caller makes sure that nothing else writes a story folder meanwhile. */
export interface StoryCleanup {
  /** The automatic cleanup: only due stories, at most 5, and a failed story waits 24 hours. */
  run(options: { user: string; skip?: Iterable<string>; only?: string }): Promise<CleanedStory[]>;
  /** Cleans one finished story at once. `undefined` when it has nothing to clean. */
  one(key: string, user: string): Promise<CleanedStory | undefined>;
  /** Cleans all finished stories at once. */
  all(user: string): Promise<{ cleaned: CleanedStory[]; failed: CleanupFailure[] }>;
}

function isSafe(name: string): boolean {
  try {
    safeSegment(name);
    return true;
  } catch {
    return false;
  }
}

async function storyKeys(storiesDir: string): Promise<string[]> {
  const entries = await readdir(storiesDir, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory() && isSafe(entry.name)).map((entry) => entry.name).sort();
}

async function isDone(deps: StoryCleanupDeps, key: string): Promise<boolean> {
  if (key.startsWith(COMMAND_PREFIX)) return true;
  const record = await deps.loadRecord(key);
  return record !== undefined && isFinished(record);
}

/** When the story ended, or `undefined` when it is not finished or has no end time. */
async function endOf(deps: StoryCleanupDeps, key: string, scan: StoryScan): Promise<number | undefined> {
  if (key.startsWith(COMMAND_PREFIX)) return scan.newestMs;
  const record = await deps.loadRecord(key);
  return record === undefined ? undefined : endTime(record);
}

/** When the folder may be cleaned, or `undefined` when it has nothing to clean. It reads the record only for a folder with work. */
async function dueAt(deps: StoryCleanupDeps, key: string): Promise<number | undefined> {
  const scan = await scanStoryFolder(workPaths(deps.workDir).storyDir(key));
  if (scan === undefined || !hasWork(scan)) return undefined;
  const ended = await endOf(deps, key, scan);
  return ended === undefined ? deps.clock.now().getTime() + RECHECK_MS : ended + deps.afterDays * DAY_MS;
}

/** Cleans the folder and writes the event of AC-816.7. */
async function clean(deps: StoryCleanupDeps, key: string, user: string): Promise<CleanedStory | undefined> {
  const paths = workPaths(deps.workDir);
  const result = await cleanStoryFolder(paths.storyDir(key), { ...deps.archive, ...(deps.signal === undefined ? {} : { signal: deps.signal }) });
  if (result === undefined) return undefined;
  await new RunLog(paths.runLog(key), deps).append({ kind: 'cleanup', user, storyKey: key, ...result });
  return { key, ...result };
}

async function cleanOne(deps: StoryCleanupDeps, key: string, user: string): Promise<CleanedStory | undefined> {
  if (!isSafe(key)) throw refused(`"${key}" is not allowed as a story key`);
  if ((await scanStoryFolder(workPaths(deps.workDir).storyDir(key))) === undefined) throw refused(`${key} has no story folder`);
  if (new Set(deps.runningStories()).has(key)) throw refused(`A unit of ${key} runs, so it is not cleaned now`);
  if (!(await isDone(deps, key))) throw refused(`${key} is not DONE or CANCELLED, so it is not cleaned`);
  return clean(deps, key, user);
}

async function cleanAll(deps: StoryCleanupDeps, user: string): Promise<{ cleaned: CleanedStory[]; failed: CleanupFailure[] }> {
  const cleaned: CleanedStory[] = [];
  const failed: CleanupFailure[] = [];
  const running = new Set(deps.runningStories());
  for (const key of await storyKeys(workPaths(deps.workDir).storiesDir)) {
    if (running.has(key)) continue;
    try {
      const scan = await scanStoryFolder(workPaths(deps.workDir).storyDir(key));
      if (scan === undefined || !hasWork(scan) || !(await isDone(deps, key))) continue;
      const result = await clean(deps, key, user);
      if (result !== undefined) cleaned.push(result);
    } catch (error) {
      deps.signal?.throwIfAborted();
      failed.push({ key, message: errorMessage(error) });
    }
  }
  return { cleaned, failed };
}

/** Makes the cleanup. It remembers in memory when a story is due and which one failed. */
export function createStoryCleanup(deps: StoryCleanupDeps): StoryCleanup {
  const waits = new Map<string, number>();
  const now = (): number => deps.clock.now().getTime();

  /** Cleans the folder when it is due. `tried` is true when the folder counts for the limit. */
  async function visit(key: string, user: string): Promise<{ tried: boolean; story?: CleanedStory }> {
    let tried = false;
    try {
      const due = await dueAt(deps, key);
      if (due === undefined) return { tried };
      if (due > now()) {
        waits.set(key, due);
        return { tried };
      }
      tried = true;
      const story = await clean(deps, key, user);
      return { tried, ...(story === undefined ? {} : { story }) };
    } catch (error) {
      if (deps.signal?.aborted !== true) {
        waits.set(key, now() + DAY_MS);
        deps.logger.warn('The cleanup of a story failed', { story: key, error: errorMessage(error) });
      }
      return { tried };
    }
  }

  return {
    async run({ user, skip = [], only }) {
      const cleaned: CleanedStory[] = [];
      if (!deps.enabled) return cleaned;
      const busy = new Set([...skip, ...deps.runningStories()]);
      let count = 0;
      for (const key of await storyKeys(workPaths(deps.workDir).storiesDir)) {
        if (count >= RUN_LIMIT || deps.signal?.aborted === true) break;
        if ((only !== undefined && key !== only) || busy.has(key) || (waits.get(key) ?? 0) > now()) continue;
        const { tried, story } = await visit(key, user);
        if (tried) count += 1;
        if (story !== undefined) cleaned.push(story);
      }
      return cleaned;
    },
    one: (key, user) => cleanOne(deps, key, user),
    all: (user) => cleanAll(deps, user),
  };
}

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const storyLine = (story: CleanedStory): string =>
  `${story.key}: ${sizeText(story.bytesBefore)} -> ${sizeText(story.bytesAfter)} (${String(story.deletedLogs)} log(s) deleted, ${String(story.archivedFiles)} file(s) archived)`;

/** The text of `railhand cleanup [<key>]`: one line for each story with the size before and after. */
export async function cleanupReport(cleanup: StoryCleanup, key: string | undefined, user: string): Promise<{ lines: string[]; failed: boolean }> {
  if (key !== undefined) {
    const story = await cleanup.one(key, user);
    return { lines: [story === undefined ? `${key}: nothing to clean` : storyLine(story)], failed: false };
  }
  const { cleaned, failed } = await cleanup.all(user);
  const lines = [...cleaned.map(storyLine), ...failed.map((entry) => `${entry.key}: failed: ${entry.message}`)];
  return { lines: lines.length === 0 ? ['No finished story has files to clean.'] : lines, failed: failed.length > 0 };
}
