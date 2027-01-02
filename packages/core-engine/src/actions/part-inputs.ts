import type { StoryRecord } from '@railhand/core-api';
import type { ContextFile, UnitInput } from '../runs/types.ts';
import type { RunUnitAction } from '../workflow/actions.ts';
import { startUnitId } from '../engine/tick.ts';
import type { ExecContext } from './context.ts';
import { readGateReport, readPlanFiles } from './delivery.ts';
import { diffText, gitContext } from './git.ts';
import { findPart, partEnv } from './part-env.ts';
import { partContextFiles, storyContextFiles } from './part-context.ts';
import { sourceCloneOf } from './source-clone.ts';
import { readSpec } from './spec-files.ts';
import { relatedContext } from './related-repositories.ts';
import { declaredSource, localRelatedOf, readKnowledge } from './unit-inputs.ts';
import { subTaskKeyOf } from '../workflow/ids.ts';
import { previousRunNote } from './previous-run.ts';
import { resumedUnitFiles } from './resumed-story.ts';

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
async function codeFolder(ctx: ExecContext, record: StoryRecord, checkoutDir: string, action: RunUnitAction): Promise<string | undefined> {
  if (DEVELOPER_PROMPTS.includes(action.promptId)) return checkoutDir;
  return sourceCloneOf(ctx, record, ctx.options.signalOf?.(startUnitId(action)));
}

async function diffOf(ctx: ExecContext, storyKey: string, partNumber: number): Promise<string> {
  const env = await partEnv(ctx, storyKey, partNumber);
  const info = await env.host.repoInfo(env.repo);
  return diffText(gitContext(ctx, env.checkoutDir, {}), `origin/${info.defaultBranch}`);
}

/** The related repositories of a unit of a part: `repositories.md` and the files of each one (AC-808.17). */
async function relatedOf(ctx: ExecContext, record: StoryRecord, promptId: string): Promise<{ files: ContextFile[]; localRelated?: string[] }> {
  const description = async (): Promise<string> => (await ctx.ports.tracker.readIssue(record.key)).text;
  const related = await relatedContext(ctx.ports.locator, record, ctx.paths.storyDir(record.key), promptId, declaredSource(ctx, description));
  const list = related.lines.length === 0 ? [] : [{ name: 'repositories.md', content: related.lines.join('\n') }];
  return { files: [...list, ...related.files], ...localRelatedOf(related) };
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
  const { files: relatedFiles, ...related } = await relatedOf(ctx, record, action.promptId);
  const contextFiles: ContextFile[] = [...(await storyContextFiles(storyDir)), ...(await partContextFiles(ctx, record, part.number, action.promptId, baseDir)), ...(await resumedUnitFiles(ctx, record, part.number, action.promptId)), ...relatedFiles];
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

  const checkout = await codeFolder(ctx, record, ctx.paths.checkoutDir(subTaskKey), action);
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
    ...related,
    ...(checkout === undefined ? {} : { checkout }),
    ...(extraSkills.length === 0 ? {} : { extraSkills }),
    ...(profileEnv === undefined ? {} : { profileEnv }),
  };
}
