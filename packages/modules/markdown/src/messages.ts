import { join } from 'node:path';
import type { IssueComment, TrackerMessage } from '@railhand/core-api';
import { nowIso, type Env } from './env.ts';
import { listNames, readText, sha256, writeText } from './files.ts';
import { parseDocument, renderDocument, textOr } from './front-matter.ts';
import { requireStoryDir } from './keys.ts';

/** Stores a message as `messages/<id>.md`. The same marker gives the same file, so it is idempotent. */
export async function postMessage(env: Env, key: string, message: TrackerMessage): Promise<{ id: string }> {
  const dir = await requireStoryDir(env, key);
  const id = sha256(message.marker).slice(0, 12);
  const file = join(dir, 'messages', `${id}.md`);
  await env.locks.run(`message:${key}:${id}`, async () => {
    if ((await readText(file)) !== undefined) return;
    await writeText(env.ctx, file, renderDocument({ id, marker: message.marker, created: nowIso(env) }, message.body));
  });
  return { id };
}

/** Reads the messages of a story folder, oldest first. */
export async function readMessages(dir: string): Promise<IssueComment[]> {
  const comments: IssueComment[] = [];
  for (const name of await listNames(join(dir, 'messages'))) {
    const text = await readText(join(dir, 'messages', name));
    if (text === undefined || !name.endsWith('.md')) continue;
    const doc = parseDocument(text);
    comments.push({ id: textOr(doc.data.id, name.slice(0, -3)), body: doc.body, created: textOr(doc.data.created, '') });
  }
  return comments.sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
}
