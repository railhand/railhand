import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseRepoRef } from '@railhand/core-api';
import type { StoryRecord } from '@railhand/core-api';
import { knowledgeDirOf } from '../knowledge/kinds.ts';
import { readPinnedKnowledge } from '../knowledge/pinned.ts';
import type { PinnedKnowledge } from '../knowledge/pinned.ts';
import type { ExecContext } from './context.ts';

const CHANGES_FILE = 'knowledge-changes.md';
const WARNINGS_FILE = 'knowledge-warnings.md';

/**
 * The knowledge files of the target repository for one unit or gate of a story, at the versions that the story recorded (AC-501.2, AC-508.1).
 * This is the one place where later steps read knowledge. In the mode `github-actions` (`knowledgeMode: current`) the files are read as they
 * are now, and a file whose time differs from the record is logged as `knowledge-changed`, saved in the record and listed for the PR report (AC-508.2).
 */
export async function readStoryKnowledge(ctx: ExecContext, record: Pick<StoryRecord, 'key' | 'repository' | 'knowledgeVersions'>): Promise<PinnedKnowledge | undefined> {
  if (record.repository === undefined) return undefined;
  const folder = ctx.options.repoFolder?.(record.repository) ?? parseRepoRef(record.repository)?.name;
  if (folder === undefined) return undefined;
  const mode = ctx.options.knowledgeMode ?? 'pinned';
  const result = await readPinnedKnowledge(knowledgeDirOf(ctx.options.workDir, folder), record.knowledgeVersions, mode);
  if (mode === 'current' && result.changed.length > 0) await recordChanges(ctx, record.key, result.changed);
  return result;
}

async function recordChanges(ctx: ExecContext, storyKey: string, changed: PinnedKnowledge['changed']): Promise<void> {
  const lines: string[] = [];
  for (const entry of changed) {
    lines.push(`Knowledge file ${entry.name} changed from ${entry.from ?? 'none'} to ${entry.to ?? 'none'} during the story`);
    const fields = { storyKey, file: entry.name, ...(entry.from === undefined ? {} : { from: entry.from }), ...(entry.to === undefined ? {} : { to: entry.to }) };
    ctx.options.logger?.warn('knowledge-changed', fields);
    await ctx.runLog(storyKey).append({ kind: 'knowledge-changed', ...fields });
  }
  await ctx.update(storyKey, (record) => {
    const gone = new Set(changed.filter((entry) => entry.to === undefined).map((entry) => entry.name));
    const updated = changed.flatMap((entry) => (entry.to === undefined ? [] : [[entry.name, entry.to] as const]));
    record.knowledgeVersions = { ...Object.fromEntries(Object.entries(record.knowledgeVersions).filter(([name]) => !gone.has(name))), ...Object.fromEntries(updated) };
  });
  await appendFile(join(ctx.paths.storyDir(storyKey), CHANGES_FILE), `${lines.map((line) => `- ${line}`).join('\n')}\n`);
}

/** The lines for the PR report about knowledge files that changed during the story (AC-508.2). */
export async function readKnowledgeChanges(storyDir: string): Promise<string[]> {
  const text = await readFile(join(storyDir, CHANGES_FILE), 'utf8').catch(() => '');
  return [...new Set(text.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2)))];
}

/** Keeps the warnings of the knowledge step (for example a library file that is too old) for the PR report (AC-509.4). */
export async function keepKnowledgeWarnings(storyDir: string, warnings: readonly string[]): Promise<void> {
  if (warnings.length === 0) return;
  await appendFile(join(storyDir, WARNINGS_FILE), `${warnings.map((line) => `- ${line.replaceAll('\n', ' ')}`).join('\n')}\n`);
}

/** The warning lines of the knowledge step for the PR report, each one once. */
export async function readKnowledgeWarnings(storyDir: string): Promise<string[]> {
  const text = await readFile(join(storyDir, WARNINGS_FILE), 'utf8').catch(() => '');
  return [...new Set(text.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2)))];
}
