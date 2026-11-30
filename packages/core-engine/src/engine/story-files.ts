import { join } from 'node:path';
import type { StoryRecord } from '@railhand/core-api';
import { renderDocument } from '../knowledge/frontmatter.ts';
import { atomicWrite, readOptional } from '../platform/files.ts';
import type { WorkPaths } from '../work/layout.ts';
import { subTaskKeyOf } from '../workflow/ids.ts';

async function writeIfChanged(file: string, content: string): Promise<void> {
  const old = await readOptional(file);
  if (old !== content) await atomicWrite(file, content);
}

/** The text of `story.md`: the facts of the record and Obsidian links to the other files of the story (AC-803.6). */
export function storyText(record: StoryRecord, folderOf: (repository: string) => string): string {
  const links = ['[[requirements]]', '[[decisions]]', '[[spec/index]]'];
  if (record.repository !== undefined) links.push(`[[../../repos/${folderOf(record.repository)}/repository]]`);
  for (const part of record.parts.filter((entry) => entry.removed !== true)) {
    links.push(`[[${subTaskKeyOf(record.key, part)}/subtask]]`);
  }
  const data = { type: 'story', key: record.key, state: record.state, kind: record.kind, owner: record.owner, ...(record.repository === undefined ? {} : { repository: record.repository }) };
  return renderDocument(data, `# ${record.key}\n\nState: ${record.state}\n\nFiles:\n\n${links.map((link) => `- ${link}`).join('\n')}\n`);
}

/** The text of `subtask.md` of a part. */
export function subTaskText(record: StoryRecord, number: number): string {
  const part = record.parts.find((entry) => entry.number === number);
  const key = subTaskKeyOf(record.key, part ?? { number });
  const data = { type: 'subtask', key, story: record.key, part: number, state: part?.state ?? 'PLANNING', title: part?.title ?? '' };
  return renderDocument(data, `# ${part?.title ?? key}\n\nStory: [[../story]]\n\nFiles:\n\n- [[plan]]\n- [[tasks]]\n`);
}

/** Writes `story.md` and the `subtask.md` of each part when their text changed. The folders are made by the write. */
export async function writeStoryFiles(paths: WorkPaths, record: StoryRecord, folderOf: (repository: string) => string): Promise<void> {
  await writeIfChanged(join(paths.storyDir(record.key), 'story.md'), storyText(record, folderOf));
  for (const part of record.parts.filter((entry) => entry.removed !== true && entry.subTaskKey !== undefined)) {
    await writeIfChanged(join(paths.subTaskDir(record.key, subTaskKeyOf(record.key, part)), 'subtask.md'), subTaskText(record, part.number));
  }
}
