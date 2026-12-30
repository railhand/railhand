import { join } from 'node:path';
import type { StoryRecord } from '@railhand/core-api';
import type { ContextFile } from '../runs/types.ts';
import { partFileName } from '../workflow/spec-docs.ts';
import type { ExecContext } from './context.ts';
import { readStoryKnowledge } from './knowledge-read.ts';
import { readPlanFiles } from './delivery.ts';
import { readSpec } from './spec-files.ts';
import { subTaskKeyOf } from '../workflow/ids.ts';
import { readTextOr } from './json-file.ts';

/** The kinds of context files that the prompts of the prompt pack tell the agent about. */
export type ContextGroup = 'spec' | 'specPart' | 'plan' | 'knowledge' | 'otherPlans';

/**
 * What the sentence "The context files of this run have ..." of each prompt promises. A prompt that is not in the table gets no more files.
 * The names of the files are listed in the prompts, so a change here needs a change of the prompt.
 */
export const CONTEXT_GROUPS: Readonly<Record<string, readonly ContextGroup[]>> = {
  'write-plan': ['spec', 'otherPlans'],
  'fix-plan': ['spec', 'knowledge'],
  'review-plan': ['spec', 'knowledge'],
  'fix-findings': ['plan', 'knowledge'],
  'fix-gate': ['specPart', 'plan', 'knowledge'],
  'handle-pr-comment': ['plan', 'knowledge'],
  'write-pr-description': ['plan', 'knowledge'],
  'resolve-conflicts': ['knowledge'],
};

/**
 * `requirements.md` and `decisions.md` of the story folder, for the units of a part and for Gate 6 (AC-2002.6). A file that the
 * story does not have, or an empty one, is left out.
 */
export async function storyContextFiles(storyDir: string): Promise<ContextFile[]> {
  const files: ContextFile[] = [];
  for (const name of ['requirements.md', 'decisions.md']) {
    const content = await readTextOr(join(storyDir, name), '');
    if (content.trim() !== '') files.push({ name, content });
  }
  return files;
}

/** The knowledge files of the target repository as `knowledge/<name>` and `knowledge/best-practices/<name>`, at the versions that the story recorded (AC-501.2). A missing file is left out. */
export async function knowledgeContextFiles(ctx: ExecContext, record: Pick<StoryRecord, 'key' | 'repository' | 'knowledgeVersions'>): Promise<ContextFile[]> {
  const found = await readStoryKnowledge(ctx, record);
  return (found?.files ?? []).filter((file) => file.text.trim() !== '').map((file) => ({ name: `knowledge/${file.name}`, content: file.text }));
}

/** The plan of a part as `plan.md` and `tasks.json`. */
export async function planContextFiles(subTaskDir: string): Promise<ContextFile[]> {
  const files = await readPlanFiles(subTaskDir);
  return files === undefined ? [] : [{ name: 'plan.md', content: files.plan }, { name: 'tasks.json', content: files.tasks }];
}

async function specContextFiles(storyDir: string, partNumber: number, onlyPart: boolean): Promise<ContextFile[]> {
  const spec = await readSpec(storyDir);
  if (spec === undefined) return [];
  const parts = spec.parts.filter((part) => !onlyPart || part.number === partNumber).map((part) => ({ name: `spec/${partFileName(part)}`, content: part.content }));
  return onlyPart ? parts : [{ name: 'spec/index.md', content: spec.index }, ...parts];
}

async function otherPlanFiles(ctx: ExecContext, record: StoryRecord, partNumber: number): Promise<ContextFile[]> {
  const files: ContextFile[] = [];
  for (const part of record.parts) {
    if (part.number === partNumber || part.removed === true) continue;
    const dir = ctx.paths.subTaskDir(record.key, subTaskKeyOf(record.key, part));
    const plan = await readTextOr(join(dir, 'plan.md'), '');
    if (plan.trim() !== '') files.push({ name: `plans/part-${String(part.number).padStart(2, '0')}-plan.md`, content: plan });
  }
  return files;
}

/** The extra context files of a unit of a part (AC-601.1): the spec, the plans of other parts, the plan of the part and the knowledge files. */
export async function partContextFiles(ctx: ExecContext, record: StoryRecord, partNumber: number, promptId: string, subTaskDir: string): Promise<ContextFile[]> {
  const files: ContextFile[] = [];
  for (const group of CONTEXT_GROUPS[promptId] ?? []) {
    if (group === 'spec' || group === 'specPart') files.push(...(await specContextFiles(ctx.paths.storyDir(record.key), partNumber, group === 'specPart')));
    else if (group === 'plan') files.push(...(await planContextFiles(subTaskDir)));
    else if (group === 'knowledge') files.push(...(await knowledgeContextFiles(ctx, record)));
    else files.push(...(await otherPlanFiles(ctx, record, partNumber)));
  }
  return files;
}
