import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { SpecSchema } from '@railhand/core-api';
import type { Spec, SpecLinks } from '@railhand/core-api';
import { atomicWrite } from '../platform/files.ts';
import type { WriteRequirementsAction, WriteSpecFilesAction } from '../workflow/actions.ts';
import { partFileName } from '../workflow/spec-docs.ts';
import type { ExecContext } from './context.ts';
import { jsonObject, readJsonFile } from './json-file.ts';
import { saveRelatedNames } from './related-repositories.ts';

/** `spec/` of a story folder. */
function specDir(ctx: ExecContext, storyKey: string): string {
  return join(ctx.paths.storyDir(storyKey), 'spec');
}

/**
 * Writes `spec/index.md`, `spec/NN-<slug>.md` and `spec/spec.json` (AC-305.1).
 * `spec.json` keeps the part data (requirement IDs, dependencies) for the sub-tasks and the plans (T-07).
 */
export async function writeSpecFiles(ctx: ExecContext, action: WriteSpecFilesAction): Promise<void> {
  const dir = specDir(ctx, action.storyKey);
  await atomicWrite(join(dir, 'index.md'), action.spec.index);
  for (const part of action.spec.parts) await atomicWrite(join(dir, partFileName(part)), part.content);
  await atomicWrite(join(dir, 'spec.json'), JSON.stringify(action.spec, null, 2));
  await ctx.runLog(action.storyKey).append({ kind: 'spec-written', storyKey: action.storyKey, parts: action.spec.parts.length });
}

/** Reads `spec/spec.json`. A missing file gives `undefined`. A broken one is a `permanent` error, so it is never taken for no spec (D-20). */
export async function readSpec(storyDir: string): Promise<Spec | undefined> {
  return readJsonFile(join(storyDir, 'spec', 'spec.json'), SpecSchema);
}

/** Saves the links that `DocsStore.publishSpec` gave. */
export async function saveSpecLinks(ctx: ExecContext, storyKey: string, links: SpecLinks): Promise<void> {
  await atomicWrite(join(specDir(ctx, storyKey), 'links.json'), JSON.stringify(links, null, 2));
}

/** Reads the saved links. A missing file gives `undefined`, a broken one a `permanent` error (D-20). */
export async function readSpecLinks(storyDir: string): Promise<SpecLinks | undefined> {
  return readJsonFile(join(storyDir, 'spec', 'links.json'), jsonObject<SpecLinks>());
}

/** Writes `requirements.md` of the story from the analysis (AC-303.1). */
export async function writeRequirements(ctx: ExecContext, action: WriteRequirementsAction): Promise<void> {
  const { review } = action;
  const lines = ['# Requirements', '', `Kind: ${review.kind}`];
  if (review.targetRepository !== undefined) lines.push(`Target repository: ${review.targetRepository}`);
  if (review.relatedRepositories.length > 0) lines.push(`Related repositories: ${review.relatedRepositories.join(', ')}`);
  for (const requirement of review.requirements) {
    lines.push('', `## ${requirement.id}`, requirement.text, '');
    for (const criterion of requirement.acceptanceCriteria) lines.push(`- ${criterion}`);
  }
  const file = join(ctx.paths.storyDir(action.storyKey), 'requirements.md');
  await mkdir(dirname(file), { recursive: true });
  await atomicWrite(file, `${lines.join('\n')}\n`);
  await saveRelatedNames(ctx.paths.storyDir(action.storyKey), review.relatedRepositories);
}
