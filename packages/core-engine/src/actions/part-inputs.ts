import { join } from 'node:path';
import { parseRepoRef } from '@railhand/core-api';
import type { StoryRecord } from '@railhand/core-api';
import { sourceDirOf } from '../knowledge/kinds.ts';
import { isDir } from '../platform/files.ts';
import type { ContextFile, UnitInput } from '../runs/types.ts';
import type { RunUnitAction } from '../workflow/actions.ts';
import type { ExecContext } from './context.ts';
import { readGateReport, readPlanFiles } from './delivery.ts';
import { diffText, gitContext } from './git.ts';
import { findPart, partEnv } from './part-env.ts';
import { partContextFiles } from './part-context.ts';
import { readSpec } from './spec-files.ts';
import { readKnowledge } from './unit-inputs.ts';
import { subTaskKeyOf } from '../workflow/ids.ts';
import { readTextOr } from './json-file.ts';
import { previousRunNote } from './previous-run.ts';

/** The prompts that need the diff of the part. */
const DIFF_PROMPTS: readonly string[] = ['write-pr-description', 'handle-pr-comment'];
/** The prompts with the role `developer` of the prompt pack. They run in the checkout of the part. A bug fix gives them the skill `bug-fix-test-first` (AC-319.1). */
export const DEVELOPER_PROMPTS: readonly string[] = ['implement-part', 'fix-gate', 'fix-findings', 'resolve-conflicts', 'handle-pr-comment', 'write-pr-description'];
/** The skill that the engine adds to the Developer runs of a bug story. */
export const BUG_SKILL = 'bug-fix-test-first';

/** The skills that the engine adds to a unit (AC-319.1). */
export function extraSkillsOf(record: StoryRecord, promptId: string): string[] {
  return record.kind === 'bug' && DEVELOPER_PROMPTS.includes(promptId) ? [BUG_SKILL] : [];
}

/** The `env` of the approved profile for a run that builds in the checkout (AC-606.1). `undefined` when there is none. */
async function profileEnvOf(ctx: ExecContext, record: StoryRecord, promptId: string): Promise<Record<string, string> | undefined> {
  if (!DEVELOPER_PROMPTS.includes(promptId) || record.repository === undefined) return undefined;
  const env = await ctx.services.profiles?.env?.(record.repository);
  return env === undefined || Object.keys(env).length === 0 ? undefined : env;
}

/** The folder where an agent reads the code: the checkout of the part, or for the plan prompts the source clone of the knowledge. */
async function codeFolder(ctx: ExecContext, record: StoryRecord, checkoutDir: string, promptId: string): Promise<string | undefined> {
  if (DEVELOPER_PROMPTS.includes(promptId)) return checkoutDir;
  if (record.repository === undefined) return undefined;
  const folder = ctx.options.repoFolder?.(record.repository) ?? parseRepoRef(record.repository)?.name ?? '';
  const source = folder === '' ? undefined : sourceDirOf(ctx.paths.checkoutsDir, folder);
  return source !== undefined && (await isDir(source)) ? source : undefined;
}

async function diffOf(ctx: ExecContext, storyKey: string, partNumber: number): Promise<string> {
  const env = await partEnv(ctx, storyKey, partNumber);
  const info = await env.host.repoInfo(env.repo);
  return diffText(gitContext(ctx, env.checkoutDir, {}), `origin/${info.defaultBranch}`);
}

/**
 * Builds the input of a unit of a part (FR-309 to FR-313). The agent reads the spec part, the plan and the tasks of the part,
 * the repository knowledge, and the decisions of the story. The rule gives the variables that it knows, and they win.
 * A bug story adds the skill `bug-fix-test-first` to the Developer runs (AC-319.1).
 */
export async function buildPartUnitInput(ctx: ExecContext, record: StoryRecord, action: RunUnitAction & { partNumber: number }): Promise<UnitInput> {
  const part = findPart(record, action.partNumber);
  const subTaskKey = subTaskKeyOf(record.key, part);
  const baseDir = ctx.paths.subTaskDir(record.key, subTaskKey);
  const storyDir = ctx.paths.storyDir(record.key);
  const specPart = (await readSpec(storyDir))?.parts.find((entry) => entry.number === part.number);
  const files = await readPlanFiles(baseDir);
  const knowledge = await readKnowledge(ctx, record);
  const previousRun = await previousRunNote(ctx, record.key, { promptId: action.promptId, partNumber: part.number }, ctx.paths.checkoutDir(subTaskKey));
  const named: [string, string][] = [
    ['requirements.md', await readTextOr(join(storyDir, 'requirements.md'), '')],
    ['decisions.md', await readTextOr(join(storyDir, 'decisions.md'), '')],
  ];
  const contextFiles: ContextFile[] = [...named.filter(([, content]) => content.trim() !== '').map(([name, content]) => ({ name, content })), ...(await partContextFiles(ctx, record, part.number, action.promptId, baseDir))];
  const variables: Record<string, string> = {
    specPart: specPart?.content ?? '',
    plan: files?.plan ?? '',
    tasks: files?.tasks ?? '[]',
    repoKnowledge: knowledge.repoKnowledge,
    gateResults: await readGateReport(baseDir),
    ...(DIFF_PROMPTS.includes(action.promptId) ? { diff: await diffOf(ctx, record.key, part.number) } : {}),
    ...(previousRun === undefined ? {} : { previousRun }),
    ...action.variables,
  };

  const checkout = await codeFolder(ctx, record, ctx.paths.checkoutDir(subTaskKey), action.promptId);
  const extraSkills = extraSkillsOf(record, action.promptId);
  const profileEnv = await profileEnvOf(ctx, record, action.promptId);
  return {
    storyKey: record.key,
    partNumber: part.number,
    promptId: action.promptId,
    round: action.round,
    variables,
    contextFiles,
    baseDir,
    ...(checkout === undefined ? {} : { checkout }),
    ...(extraSkills.length === 0 ? {} : { extraSkills }),
    ...(profileEnv === undefined ? {} : { profileEnv }),
  };
}
