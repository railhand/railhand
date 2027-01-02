import { join } from 'node:path';
import { PlanTaskSchema, parseRepoRef } from '@railhand/core-api';
import type { CodeHost, IssueTracker, PartRecord, Signal, StoryRecord } from '@railhand/core-api';
import { z } from 'zod';
import { readDelivery } from '../actions/delivery.ts';
import { readJsonFile, readOrBroken } from '../actions/json-file.ts';
import type { BrokenFileError } from '../actions/json-file.ts';
import { readOptional } from '../platform/files.ts';
import type { WorkPaths } from '../work/layout.ts';
import type { HostFacts, PartObservation } from '../workflow/part-types.ts';
import { subTaskKeyOf } from '../workflow/ids.ts';

/** What the observation of the parts reads. */
export interface PartObserveDeps {
  paths: WorkPaths;
  tracker: IssueTracker;
  codeHost(hostId: string): CodeHost | undefined;
  /** The settings of the code host of a host ID (bot reviewer and reviewers). */
  hostFacts(hostId: string): HostFacts;
  /** Signals that a request file gave for a sub-task key and that no tracker has yet. */
  requestSignals?(key: string): Signal[];
  /** Hides secrets in a CI log, which goes to a fix agent (AC-804.5). */
  mask(text: string): string;
}

const NO_FACTS: HostFacts = { botReviewer: 'none', reviewers: [], reviewerTeams: [] };

/** True for a part that still needs its pull request read. A part that is over does not. */
function wantsPr(part: PartRecord): boolean {
  return part.pr !== undefined && part.removed !== true && part.state !== 'DONE' && part.state !== 'CANCELLED';
}

/** The facts of the pull request of a part. The code host is read only for a part with a pull request (AC-811.3). */
async function prFacts(deps: PartObserveDeps, record: StoryRecord, part: PartRecord, pushedAt: string | undefined): Promise<Partial<PartObservation>> {
  const repo = record.repository === undefined ? undefined : parseRepoRef(record.repository);
  const host = repo === undefined ? undefined : deps.codeHost(repo.hostId);
  if (repo === undefined || host === undefined || part.pr === undefined || !wantsPr(part)) return {};
  const pr = await host.readPullRequest(repo, part.pr.number);
  const info = await host.repoInfo(repo);
  const checks = await host.listChecks(repo, pr.headSha);
  const checkLogs: Record<string, string> = {};
  for (const check of checks.filter((entry) => entry.conclusion === 'failure')) checkLogs[check.id] = deps.mask(await host.readCheckLog(repo, check, 200));
  const asksBot = deps.hostFacts(repo.hostId).botReviewer === 'copilot';
  const botReview = pushedAt === undefined || !asksBot ? undefined : await host.latestBotReview(repo, pr.number, pushedAt);
  const threads = await host.listReviewThreads(repo, pr.number);
  return { pr, requiredChecks: info.requiredChecks, requireUpToDate: info.requireUpToDate, checks, checkLogs, threads, ...(botReview === undefined ? {} : { botReview }) };
}

/**
 * The facts of every part of a story: plan files, delivery, signals of the sub-task and the pull request (workflow section 4.1).
 * `broken` collects the broken `delivery.json` and `tasks.json` files (see `readOrBroken`).
 */
export async function observeParts(deps: PartObserveDeps, record: StoryRecord, broken?: BrokenFileError[]): Promise<Record<number, PartObservation>> {
  const result: Record<number, PartObservation> = {};
  const repo = record.repository === undefined ? undefined : parseRepoRef(record.repository);
  for (const part of record.parts) {
    const subTaskKey = subTaskKeyOf(record.key, part);
    const dir = deps.paths.subTaskDir(record.key, subTaskKey);
    const delivery = await readOrBroken(readDelivery(dir), undefined, broken);
    // A missing file gives no plan. A broken one is an error or goes into `broken`, so no rule takes it for a part without a plan (D-49).
    const tasks = await readOrBroken(readJsonFile(join(dir, 'tasks.json'), z.array(PlanTaskSchema)), undefined, broken);
    const plan = await readOptional(join(dir, 'plan.md'));
    const tracked = part.subTaskKey === undefined ? [] : await deps.tracker.readSignals(subTaskKey, part.expected ?? { status: '', labels: [] }).catch(() => [] as Signal[]);
    result[part.number] = {
      number: part.number,
      ...(delivery === undefined ? { brokenDelivery: true } : { delivery }),
      signals: [...tracked, ...(deps.requestSignals?.(subTaskKey) ?? [])],
      host: repo === undefined ? NO_FACTS : deps.hostFacts(repo.hostId),
      ...(plan !== undefined && tasks !== undefined ? { plan: { plan, tasks } } : {}),
      ...(await prFacts(deps, record, part, delivery?.pushedAt)),
    };
  }
  return result;
}
