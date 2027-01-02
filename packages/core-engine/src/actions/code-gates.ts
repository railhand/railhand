import { join } from 'node:path';
import { z } from 'zod';
import type { CodeGateRequest, GateReport, RepoSettings } from '../engine/services.ts';
import { startUnitId } from '../engine/tick.ts';
import { atomicWrite } from '../platform/files.ts';
import type { RunCodeGatesAction } from '../workflow/actions.ts';
import { partUnitId, stagePrompt, subTaskKeyOf } from '../workflow/ids.ts';
import { RUNNING_PART_STATES } from '../workflow/part-state.ts';
import type { ExecContext } from './context.ts';
import { gateReportFile, readGateReport, readPlanFiles, readPlanTasks } from './delivery.ts';
import { findPart, partEnv } from './part-env.ts';
import { knowledgeContextFiles, planContextFiles, storyContextFiles } from './part-context.ts';
import { extraTouches, resumedStoryFiles } from './resumed-story.ts';
import type { PartEnv } from './part-env.ts';
import { saveGateOutcome } from './outcomes.ts';
import { renderReport } from './pr-body.ts';
import { jsonObject, readJsonFile } from './json-file.ts';
import { readSpec } from './spec-files.ts';
import { readKnowledge } from './unit-inputs.ts';

const DEFAULT_SETTINGS: RepoSettings = { autonomy: 'full', humanReviewAreas: [] };
const REPORTS_FILE = 'gate-reports.json';

/** The settings of the repository profile. */
export async function settingsOf(ctx: ExecContext, repository: string): Promise<RepoSettings> {
  return (await ctx.services.profiles?.settings(repository)) ?? DEFAULT_SETTINGS;
}

/** The files that the plan of a part changes. */
async function touchesOf(subTaskDir: string): Promise<string[]> {
  return (await readPlanTasks(subTaskDir)).flatMap((task) => task.touches);
}

/**
 * The `touches` of the part for Gate 5. A `pr-fix` story has no plan, so every path counts as planned (AC-321.5).
 * A part with no plan tasks (the plan files are gone) has `noPlan`, so Gate 5 does not fail on every file (AC-408.6).
 * After the resume of a block for files outside the plan, a few more files count as planned (AC-408.11).
 */
async function planTouchesOf(env: PartEnv): Promise<Pick<CodeGateRequest['plan'], 'touches' | 'noPlan'>> {
  if (env.record.kind === 'pr-fix') return { touches: ['**'] };
  const tasks = await readPlanTasks(env.subTaskDir);
  if (tasks.length === 0) return { touches: [], noPlan: true };
  return { touches: [...tasks.flatMap((task) => task.touches), ...(await extraTouches(env.record, env.part.number))] };
}

/** The touches of the other parts that run now (AC-408.6). */
async function othersOf(ctx: ExecContext, env: PartEnv): Promise<CodeGateRequest['others']> {
  const others: CodeGateRequest['others'] = [];
  for (const part of env.record.parts) {
    if (part.number === env.part.number || part.removed === true || !RUNNING_PART_STATES.includes(part.state)) continue;
    const dir = ctx.paths.subTaskDir(env.record.key, subTaskKeyOf(env.record.key, part));
    others.push({ part: part.number, touches: await touchesOf(dir) });
  }
  return others;
}

/** Reads the latest report of each gate of a part. A missing file gives no report, a broken one a `permanent` error (D-20). */
export async function readReports(subTaskDir: string): Promise<GateReport[]> {
  return (await readJsonFile(join(subTaskDir, REPORTS_FILE), z.array(jsonObject<GateReport>()))) ?? [];
}

/** Keeps the latest report of each gate and writes the gate report as Markdown. It is the input of `write-pr-description`. */
async function saveReports(subTaskDir: string, reports: readonly GateReport[], autonomy: RepoSettings['autonomy']): Promise<void> {
  const old = await readReports(subTaskDir);
  const merged = [...old.filter((entry) => !reports.some((report) => report.gate === entry.gate)), ...reports];
  await atomicWrite(join(subTaskDir, REPORTS_FILE), JSON.stringify(merged, null, 2));
  await atomicWrite(gateReportFile(subTaskDir), renderReport({ autonomy, reports: merged, warnings: [], openComments: [] }));
}

async function buildRequest(ctx: ExecContext, env: PartEnv, action: RunCodeGatesAction, settings: RepoSettings): Promise<CodeGateRequest> {
  const info = await env.host.repoInfo(env.repo);
  const files = await readPlanFiles(env.subTaskDir);
  const spec = await readSpec(ctx.paths.storyDir(env.record.key));
  const knowledge = await readKnowledge(ctx, env.record);
  return {
    gate: 'code',
    storyKey: env.record.key,
    storyKind: env.record.kind,
    partNumber: action.part,
    stage: action.stage,
    round: action.round,
    checkout: env.checkoutDir,
    baseDir: env.subTaskDir,
    baseRef: `origin/${info.defaultBranch}`,
    repository: env.repository,
    autonomy: settings.autonomy,
    plan: { part: action.part, ...(await planTouchesOf(env)), task: files?.plan ?? '' },
    others: await othersOf(ctx, env),
    specPart: spec?.parts.find((entry) => entry.number === action.part)?.content ?? '',
    repoKnowledge: knowledge.repoKnowledge,
    ...(action.stage === 'review' ? await reviewInputs(ctx, env) : {}),
  };
}

/** What Gate 6 gets besides the code: the results of the other gates, and the files that the review prompts name (AC-409.3, AC-2002.6). */
async function reviewInputs(ctx: ExecContext, env: PartEnv): Promise<Pick<CodeGateRequest, 'gateResults' | 'contextFiles'>> {
  const contextFiles = [
    ...(await storyContextFiles(ctx.paths.storyDir(env.record.key))),
    ...(await resumedStoryFiles(ctx, env.record, env.part.number)),
    ...(await planContextFiles(env.subTaskDir)),
    ...(await knowledgeContextFiles(ctx, env.record)),
  ];
  return { gateResults: await readGateReport(env.subTaskDir), contextFiles };
}

/**
 * Runs the code gates of a part (AC-311.1). A gate with the status `ERROR` is a tool failure of kind `transient`. It goes to the Team Lead
 * and never to a fix agent (AC-401.3). The latest report of each gate is kept for the pull request.
 * A stop of the run saves nothing, so the gates run again later.
 */
export async function runCodeGates(ctx: ExecContext, action: RunCodeGatesAction): Promise<void> {
  const env = await partEnv(ctx, action.storyKey, action.part);
  const settings = await settingsOf(ctx, env.repository);
  const signal = ctx.options.signalOf?.(startUnitId(action));
  const request = await buildRequest(ctx, env, action, settings);
  const reports = await ctx.services.gates.run(signal === undefined ? request : { ...request, signal });
  if (signal?.aborted === true) return;
  await saveReports(env.subTaskDir, reports, settings.autonomy);
  const promptId = stagePrompt(action.stage);
  const id = partUnitId(action.storyKey, action.part, promptId, action.round);
  await saveGateOutcome(ctx, { id, promptId, round: action.round, partNumber: action.part, step: 'gates', ok: true, results: reports }, reports, { storyKey: action.storyKey, state: findPart(env.record, action.part).state });
  await ctx.runLog(action.storyKey).append({ kind: 'gates', storyKey: action.storyKey, part: action.part, stage: action.stage, statuses: reports.map((report) => report.status) });
}
