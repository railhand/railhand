import { join } from 'node:path';
import type { SubTaskInput, SubTaskRef } from '@railhand/core-api';
import { permanent, type Env } from './env.ts';
import { listNames, readText, writeText } from './files.ts';
import { parseDocument, renderDocument, textOr } from './front-matter.ts';
import { checkedKey, requireStoryDir } from './keys.ts';
import { subTaskKey } from './layout.ts';

const LINKS = '\n## Links\n';

/** The version in a file name such as `plan-01-api-v10.md`. A name without a version gives 0. */
function versionOf(name: string): number {
  return Number(/-v(\d+)\./.exec(name)?.[1] ?? 0);
}

/** The file with the highest version. Of files with the same version, the last one in text order is used. */
async function newest(dir: string, prefix: string, pattern: RegExp): Promise<string | undefined> {
  const names = (await listNames(dir)).filter((name) => pattern.test(name) && name.startsWith(prefix));
  return names.sort((a, b) => versionOf(a) - versionOf(b)).at(-1);
}

/** The links section: relative links to the spec part, the plan and the tasks (AC-1106.1). */
async function renderLinks(storyDir: string, key: string, part: number): Promise<string> {
  const lines: string[] = [];
  const number = String(part).padStart(2, '0');
  const spec = await newest(join(storyDir, 'spec'), `${number}-`, /\.md$/);
  if (spec !== undefined) lines.push(`- [Spec part](../spec/${spec})`);
  const own = join(storyDir, 'subtasks', key);
  const plan = await newest(own, 'plan', /./);
  if (plan !== undefined) lines.push(`- [Plan](${key}/${plan})`);
  const tasks = await newest(own, 'tasks', /./);
  if (tasks !== undefined) lines.push(`- [Tasks](${key}/${tasks})`);
  return `${LINKS.trimStart()}\n${lines.length > 0 ? lines.join('\n') : 'No links yet.'}\n`;
}

/** The path of the sub-task file. */
export function subTaskFile(storyDir: string, key: string): string {
  return join(storyDir, 'subtasks', `${key}.md`);
}

/** Creates or updates the file of one part (AC-1106.1). The key is `<story key>-NN`, so a retry finds the same file. */
export async function upsertSubTask(env: Env, storyKey: string, part: SubTaskInput): Promise<SubTaskRef> {
  const storyDir = await requireStoryDir(env, storyKey);
  const key = subTaskKey(storyKey, part.number);
  const file = subTaskFile(storyDir, key);
  return env.locks.run(`subtask:${key}`, async () => {
    const created = (await readText(file)) === undefined;
    const data: Record<string, unknown> = {
      key,
      part: part.number,
      title: part.title,
      state: part.state,
      dependsOn: part.dependsOn.map((number) => subTaskKey(storyKey, number)),
      branch: part.branch,
      pr: part.pr?.url,
    };
    const ids = part.requirementIds.length > 0 ? part.requirementIds.map((id) => `- ${id}`).join('\n') : '- none';
    const body = `# ${part.title}\n\n## Goal\n\n${part.description}\n\n## Requirements\n\n${ids}\n\n${await renderLinks(storyDir, key, part.number)}`;
    await writeText(env.ctx, file, renderDocument(data, body));
    return { key, url: file, created };
  });
}

async function requireFile(env: Env, key: string): Promise<{ file: string; storyDir: string }> {
  const parsed = checkedKey(env, key);
  if (parsed.part === undefined) throw permanent(env, `"${key}" is a story key, a sub-task key is needed`);
  const storyDir = await requireStoryDir(env, key);
  const file = subTaskFile(storyDir, key);
  if ((await readText(file)) === undefined) throw permanent(env, `The sub-task ${key} does not exist`, { key });
  return { file, storyDir };
}

/** Changes front matter values of an existing sub-task file. The body stays. */
export async function updateSubTask(env: Env, key: string, change: Record<string, unknown>): Promise<void> {
  await env.locks.run(`subtask:${key}`, async () => {
    const { file } = await requireFile(env, key);
    const doc = parseDocument((await readText(file)) ?? '');
    await writeText(env.ctx, file, renderDocument({ ...doc.data, ...change }, doc.body));
  });
}

/** Sets `state: CANCELLED`. The file stays (AC-1106.3). */
export async function closeSubTask(env: Env, key: string): Promise<void> {
  await updateSubTask(env, key, { state: 'CANCELLED' });
}

/** Writes the sub-task keys that block this part. */
export async function setBlockedBy(env: Env, key: string, blockedBy: string[]): Promise<void> {
  for (const other of blockedBy) checkedKey(env, other);
  await updateSubTask(env, key, { dependsOn: [...new Set(blockedBy)].sort() });
}

/** Writes the links section again, after a file was attached to the sub-task. */
export async function refreshLinks(env: Env, key: string): Promise<void> {
  await env.locks.run(`subtask:${key}`, async () => {
    const { file, storyDir } = await requireFile(env, key);
    const doc = parseDocument((await readText(file)) ?? '');
    const at = doc.body.indexOf(LINKS);
    const head = at < 0 ? doc.body.trimEnd() : doc.body.slice(0, at);
    const part = Number(doc.data.part);
    await writeText(env.ctx, file, renderDocument(doc.data, `${head.trimEnd()}\n\n${await renderLinks(storyDir, key, part)}`));
  });
}

/** The state that a sub-task file shows, or undefined when the file is missing. */
export async function readSubTaskState(env: Env, key: string): Promise<{ title: string; state: string; body: string } | undefined> {
  const parsed = checkedKey(env, key);
  const storyDir = await env.layout.locate(parsed.story);
  const text = storyDir === undefined ? undefined : await readText(subTaskFile(storyDir, key));
  if (text === undefined) return undefined;
  const doc = parseDocument(text);
  return { title: textOr(doc.data.title, key), state: textOr(doc.data.state, ''), body: doc.body };
}
