import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Issue, IssueAttachment, RoundAnswers, Signal } from '@railhand/core-api';
import { permanent, type Env } from './env.ts';
import { listNames } from './files.ts';
import { checkedKey, requireStoryDir } from './keys.ts';
import { readMessages } from './messages.ts';
import { REVIEW_FILE, STORY_FILE, problemOf } from './person-files.ts';
import { parseAnswers, roundFileName } from './questions.ts';
import { latestRound } from './state-store.ts';
import type { MarkdownStateStore } from './state-store.ts';
import { readSubTaskState, subTaskFile } from './subtasks.ts';
import { checkReviewFile, checkStoryFile, PRIORITY_NUMBERS, type StoryFile } from './story-file.ts';

const FINAL = new Set(['DONE', 'CANCELLED']);

/** Reports or clears the problem of a person file. Returns true when the file is usable. */
async function usable(env: Env, abs: string, reason: string | undefined): Promise<boolean> {
  const location = env.layout.rel(abs);
  if (reason === undefined) {
    env.attention.resolve(location);
    return true;
  }
  if (env.attention.report(location, reason)) {
    env.ctx.logger.warn('A person file cannot be used', { file: location, reason });
    await env.overview.refresh();
  }
  return false;
}

async function readStory(env: Env, dir: string): Promise<StoryFile> {
  const abs = join(dir, STORY_FILE);
  const loaded = await env.cache.load(abs);
  if (loaded.kind === 'missing') throw permanent(env, `story.md is missing in ${env.layout.rel(dir)}`);
  const reason = problemOf(STORY_FILE, loaded);
  await usable(env, abs, reason);
  const checked = loaded.kind === 'ok' ? checkStoryFile(loaded.doc) : undefined;
  if (checked?.ok !== true) throw permanent(env, `story.md of ${env.layout.rel(dir)} cannot be used: ${reason ?? 'unknown problem'}`);
  return checked.story;
}

function attachmentOf(path: string, name: string, size: number): IssueAttachment {
  return { name, sizeBytes: size, read: async () => new Uint8Array(await readFile(path)) };
}

async function readAttachments(dir: string): Promise<IssueAttachment[]> {
  const files: IssueAttachment[] = [];
  for (const name of await listNames(join(dir, 'files'))) {
    const info = await stat(join(dir, 'files', name));
    if (info.isFile()) files.push(attachmentOf(join(dir, 'files', name), name, info.size));
  }
  return files;
}

/** Reads one story or one sub-task as an `Issue` (AC-1110.1). */
export async function readIssue(env: Env, state: MarkdownStateStore, key: string): Promise<Issue> {
  const parsed = checkedKey(env, key);
  const dir = await requireStoryDir(env, key);
  const story = await readStory(env, dir);
  const record = await state.load(parsed.story);
  const info = await stat(join(dir, STORY_FILE));
  const user = { id: story.owner ?? env.config.owner, name: story.owner ?? env.config.owner };
  const base = {
    key,
    url: join(dir, STORY_FILE),
    title: story.title,
    text: story.body,
    type: story.type,
    kind: story.type,
    priority: PRIORITY_NUMBERS[story.priority],
    reporter: user,
    assignee: user,
    ...(story.repository === undefined ? {} : { repository: story.repository }),
    labels: [],
    links: story.pullRequest === undefined ? [] : [{ url: story.pullRequest, relation: 'pull request' }],
    updated: info.mtime.toISOString(),
  };
  if (parsed.part !== undefined) {
    const sub = await readSubTaskState(env, key);
    if (sub === undefined) throw permanent(env, `The sub-task ${key} does not exist`, { key });
    return { ...base, url: subTaskFile(dir, key), title: sub.title, text: sub.body, status: sub.state, isFinal: FINAL.has(sub.state), comments: [], attachments: [] };
  }
  const status = record?.state ?? 'ANALYZING';
  return { ...base, status, isFinal: FINAL.has(status), comments: await readMessages(dir), attachments: await readAttachments(dir) };
}

const REQUESTS = { resume: 'resume', cancel: 'cancel', refine: 'needs-refinement' } as const;

/** Reads the signals of a person from the files of the story (AC-1107.1). */
export async function readSignals(env: Env, key: string): Promise<Signal[]> {
  const parsed = checkedKey(env, key);
  const dir = await requireStoryDir(env, key);
  if (parsed.part !== undefined) return [];
  const signals: Signal[] = [];
  const storyPath = join(dir, STORY_FILE);
  const story = await env.cache.load(storyPath);
  if (story.kind === 'ok' && (await usable(env, storyPath, problemOf(STORY_FILE, story)))) {
    const checked = checkStoryFile(story.doc);
    if (checked.ok && checked.story.request !== undefined) {
      signals.push({ kind: REQUESTS[checked.story.request], at: new Date(story.mtimeMs).toISOString() });
    }
  } else if (story.kind === 'invalid') await usable(env, storyPath, story.reason);
  const round = await latestRound(dir);
  if (round !== undefined && (await roundStatus(env, dir, round)) === 'answered') signals.push({ kind: 'answered' });
  const reviewPath = join(dir, REVIEW_FILE);
  const review = await env.cache.load(reviewPath);
  if (review.kind !== 'missing' && (await usable(env, reviewPath, problemOf(REVIEW_FILE, review))) && review.kind === 'ok') {
    const decision = checkReviewFile(review.doc);
    if ('decision' in decision && decision.decision !== 'pending') signals.push({ kind: decision.decision, at: new Date(review.mtimeMs).toISOString() });
  }
  return signals;
}

async function roundStatus(env: Env, dir: string, round: number): Promise<string | undefined> {
  const abs = join(dir, 'questions', roundFileName(round));
  const loaded = await env.cache.load(abs);
  if (loaded.kind === 'missing') return undefined;
  const reason = problemOf(`questions/${roundFileName(round)}`, loaded);
  if (!(await usable(env, abs, reason)) || loaded.kind !== 'ok') return undefined;
  return String(loaded.doc.data.status);
}

/** Reads the answers of one round when its status is `answered` (AC-1103.2). */
export async function readAnswers(env: Env, key: string, round: number): Promise<RoundAnswers | undefined> {
  const dir = await requireStoryDir(env, key);
  const abs = join(dir, 'questions', roundFileName(round));
  if ((await roundStatus(env, dir, round)) !== 'answered') return undefined;
  const loaded = await env.cache.load(abs);
  if (loaded.kind !== 'ok') return undefined;
  const ids = Array.isArray(loaded.doc.data.questions) ? loaded.doc.data.questions.map(String) : [];
  return { round, answers: parseAnswers(loaded.doc.body, ids), answeredAt: new Date(loaded.mtimeMs).toISOString() };
}
