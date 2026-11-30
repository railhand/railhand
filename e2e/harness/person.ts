import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { E2eEnv } from './env.ts';
import { names, storyDirOf } from './story.ts';

/** The person puts the story file of the scenario into `inbox/` (README of the Markdown folder). Returns the file name. */
export async function putStoryInInbox(env: E2eEnv, name = 'story.md'): Promise<string> {
  await mkdir(join(env.mdDir, 'inbox'), { recursive: true });
  const target = join(env.mdDir, 'inbox', name);
  await copyFile(join(env.scenarioDir, 'story.md'), target);
  return target;
}

/** The newest question round file of a story that has `status: open`, or `undefined`. */
export async function openRoundFile(env: E2eEnv, key: string): Promise<string | undefined> {
  const dir = join(storyDirOf(env, key), 'questions');
  for (const name of (await names(dir)).reverse()) {
    if (!/^round-\d+\.md$/.test(name)) continue;
    const text = await readFile(join(dir, name), 'utf8');
    if (/^status:\s*open\s*$/m.test(text)) return join(dir, name);
  }
  return undefined;
}

/** What the person writes after `Answer:`: the text for the heading of a question. */
export type Answerer = (heading: string, round: string) => string;

/**
 * The person answers an open round: writes a text after each `Answer:` and sets `status: answered` (markdown spec section 3.2).
 * The question of a profile approval is answered with `approve`. Returns the file name, or `undefined` when no round is open.
 */
export async function answerOpenRound(env: E2eEnv, key: string, answer: Answerer): Promise<string | undefined> {
  const file = await openRoundFile(env, key);
  if (file === undefined) return undefined;
  const text = await readFile(file, 'utf8');
  let heading = '';
  const lines = text.split('\n').map((line) => {
    if (line.startsWith('## ')) heading = line.slice(3);
    if (/^Answer:\s*$/.test(line)) return `Answer: ${answer(heading, text)}`;
    return line.replace(/^status:\s*open\s*$/, 'status: answered');
  });
  await writeFile(file, lines.join('\n'));
  return file;
}

/** True when a round file is the approval of the repository profile (knowledge spec FR-512). */
export function isApprovalRound(text: string): boolean {
  return /approve/i.test(text) && /commands?/i.test(text);
}

/** The person approves the spec: `decision: approved` in `spec-review.md`. Returns false when there is no pending review. */
export async function approveSpec(env: E2eEnv, key: string): Promise<boolean> {
  const file = join(storyDirOf(env, key), 'spec-review.md');
  const text = await readFile(file, 'utf8').catch(() => undefined);
  if (text === undefined || !/^decision:\s*pending\s*$/m.test(text)) return false;
  await writeFile(file, text.replace(/^decision:\s*pending\s*$/m, 'decision: approved'));
  return true;
}
