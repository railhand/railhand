import { OrchError } from '@railhand/core-api';
import type { PartRecord } from '@railhand/core-api';
import { homedir } from 'node:os';
import { matchesAny } from '../gates/glob.ts';
import { budgetMarker } from '../lead/health.ts';
import { readRunLog } from '../log/run-log.ts';
import { runStatsOfEvents } from '../log/run-stats.ts';
import { usageOfEvents } from '../log/usage.ts';
import type { OpenOrUpdatePrAction } from '../workflow/actions.ts';
import { readReports, settingsOf } from './code-gates.ts';
import { externalWrite } from './context.ts';
import type { ExecContext } from './context.ts';
import { readDelivery, readPrText, saveDelivery, savePrText } from './delivery.ts';
import { changedNames, gitContext } from './git.ts';
import { readKnowledgeChanges, readKnowledgeWarnings } from './knowledge-read.ts';
import { findPart, partEnv } from './part-env.ts';
import type { PartEnv } from './part-env.ts';
import { composePrBody, labelsOf } from './pr-body.ts';
import { publicText } from './public-text.ts';
import { safePrLink, findLocalPath, localPathError } from './pr-links.ts';
import type { BodyLink } from './pr-body.ts';
import { readSpecLinks } from './spec-files.ts';

async function issueUrl(ctx: ExecContext, key: string): Promise<string | undefined> {
  const issue = await ctx.ports.tracker.readIssue(key).catch(() => undefined);
  return issue?.url;
}

/** The links of the pull request body: sub-task, story, spec part and the pull requests of the blocking parts (AC-312.3). */
async function linksOf(ctx: ExecContext, env: PartEnv): Promise<BodyLink[]> {
  const links: BodyLink[] = [];
  const add = (label: string, source: string | undefined, fallback: string): void => {
    links.push({ label, url: safePrLink(source ?? '', fallback), fallback });
  };
  add('Sub-task', await issueUrl(ctx, env.subTaskKey), env.subTaskKey);
  add('Story', await issueUrl(ctx, env.record.key), env.record.key);
  const spec = (await readSpecLinks(ctx.paths.storyDir(env.record.key)))?.parts.find((entry) => entry.number === env.part.number)?.link;
  if (spec !== undefined) add('Spec part', spec, `${env.record.key}, part ${String(env.part.number)}`);
  for (const number of env.part.dependsOn) {
    const blocker = env.record.parts.find((entry) => entry.number === number);
    if (blocker?.pr !== undefined) add(`Blocking part ${String(number).padStart(2, '0')}`, blocker.pr.url, `${env.record.key}, part ${String(number)}`);
  }
  return links;
}

async function addLabels(ctx: ExecContext, env: PartEnv, number: number, autonomy: Parameters<typeof labelsOf>[0], areas: readonly string[], baseBranch: string): Promise<void> {
  const git = gitContext(ctx, env.checkoutDir, {});
  const names = areas.length === 0 ? [] : await changedNames(git, `origin/${baseBranch}`).catch(() => [] as string[]);
  const labels = labelsOf(autonomy, names.some((name) => matchesAny(areas, name)));
  if (labels.length > 0) await env.host.addLabels(env.repo, number, labels);
}

const BUDGET_NOT_VERIFIED = 'The agent module reports no cost, so the story cost limit is NOT_VERIFIED.';

/**
 * Opens a draft pull request, or updates the one that exists for the branch (AC-312.2). The code host is asked first, so a retry
 * after a crash opens no second pull request. The body has the description, the links and the gate report, and no tool mark (AC-312.3).
 * The title and the body pass the mask before the code host gets them (AC-804.8).
 * The labels follow the profile (AC-312.6, AC-312.7).
 * A title or a body with a local path stops the action before any call of the code host. Its text and warnings are not saved,
 * so a later try without them is not stopped (AC-312.8, D-108).
 */
export async function openOrUpdatePr(ctx: ExecContext, action: OpenOrUpdatePrAction): Promise<void> {
  const env = await partEnv(ctx, action.storyKey, action.part);
  const branch = env.part.branch;
  if (branch === undefined) throw new OrchError('permanent', `Part ${String(action.part)} has no branch`, { system: 'code-host' });
  const text = action.text ?? (await readPrText(env.subTaskDir));
  if (text === undefined) throw new OrchError('permanent', `Part ${String(action.part)} has no text for the pull request`, { system: 'code-host' });
  const warnings = [...new Set([...((await readDelivery(env.subTaskDir)).warnings ?? []), ...action.warnings])];
  const settings = await settingsOf(ctx, env.repository);
  const logEvents = await readRunLog(ctx.paths.runLog(action.storyKey)).catch(() => []);
  const usage = usageOfEvents(logEvents);
  const runStats = runStatsOfEvents(logEvents);
  const body = composePrBody({
    autonomy: settings.autonomy,
    ...(usage === undefined ? {} : { usage }),
    ...(runStats === undefined ? {} : { runStats }),
    reports: await readReports(env.subTaskDir),
    warnings: [
      ...warnings,
      ...(await readKnowledgeWarnings(ctx.paths.storyDir(action.storyKey))),
      ...(await readKnowledgeChanges(ctx.paths.storyDir(action.storyKey))),
      // The cost check before a unit leaves this mark, so the person who reads the pull request knows the limit was not checked (AC-412.1).
      ...(env.record.handled.commentIds.includes(budgetMarker(action.storyKey)) ? [BUDGET_NOT_VERIFIED] : []),
    ],
    openComments: action.openComments,
    description: text.body,
    links: await linksOf(ctx, env),
  });
  const roots = [ctx.paths.storyDir(action.storyKey), ctx.paths.workDir, homedir(), ctx.paths.checkoutsDir, env.checkoutDir];
  // The check reads the text before the mask, because the mask can change a part of a path.
  const finding = findLocalPath(text.title, body, roots);
  if (finding !== undefined) throw new OrchError('permanent', localPathError(finding), { system: 'code-host' });
  if (action.text !== undefined) await savePrText(env.subTaskDir, action.text);
  await saveDelivery(env.subTaskDir, (old) => ({ ...old, warnings }));
  const info = await env.host.repoInfo(env.repo);
  const published = { title: publicText(ctx, text.title), body: publicText(ctx, body) };
  const event = { storyKey: action.storyKey, user: env.record.owner, tool: 'code-host', target: branch, action: 'open-or-update-pr', idempotencyKey: action.idempotencyKey };
  const number = await externalWrite(ctx, event, async () => {
    const existing = await env.host.findPullRequest(env.repo, branch);
    if (existing === undefined) return (await env.host.openDraftPullRequest(env.repo, { ...published, head: branch, base: info.defaultBranch })).number;
    await env.host.updatePullRequest(env.repo, existing.number, published);
    return existing.number;
  });
  const pr = await env.host.readPullRequest(env.repo, number);
  await ctx.update(action.storyKey, (record) => {
    const part: PartRecord = findPart(record, action.part);
    part.pr = { number: pr.number, url: pr.url };
  });
  await addLabels(ctx, env, number, settings.autonomy, settings.humanReviewAreas, info.defaultBranch);
}
