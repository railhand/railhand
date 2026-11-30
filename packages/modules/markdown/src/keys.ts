import type { Env } from './env.ts';
import { permanent } from './env.ts';
import { parseKey, type ParsedKey } from './layout.ts';

/** Checks a key from outside. A key never holds a path, so it cannot leave the folder. */
export function checkedKey(env: Env, key: string): ParsedKey {
  const parsed = parseKey(key);
  if (parsed === undefined) throw permanent(env, `"${key}" is not a story key like TASK-0001 or a sub-task key like TASK-0001-01`);
  return parsed;
}

/** Checks a story key (no part number). */
export function checkedStoryKey(env: Env, key: string): string {
  const parsed = checkedKey(env, key);
  if (parsed.part !== undefined) throw permanent(env, `"${key}" is a sub-task key, a story key is needed`);
  return parsed.story;
}

/** The folder of a known story. It throws a `permanent` error for an unknown story. */
export async function requireStoryDir(env: Env, key: string): Promise<string> {
  const story = checkedKey(env, key).story;
  const dir = await env.layout.locate(story);
  if (dir === undefined) throw permanent(env, `The story ${story} does not exist in ${env.layout.root}`, { key });
  return dir;
}
