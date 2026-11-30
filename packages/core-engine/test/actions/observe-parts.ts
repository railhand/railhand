import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PlanTaskSchema, parseRepoRef } from '@railhand/core-api';
import type { CodeHost, IssueTracker, StoryRecord } from '@railhand/core-api';
import { z } from 'zod';
import type { Delivery, HostFacts, PartObservation } from '../../src/workflow/part-types.ts';
import type { WorkPaths } from '../../src/work/layout.ts';

async function json<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

/** What a test `observe` needs to read the facts of the parts (the real `observe` is task T-11). */
export interface PartObserveDeps {
  paths: WorkPaths;
  tracker: IssueTracker;
  host: CodeHost | undefined;
  hostFacts: HostFacts;
}

async function prFacts(deps: PartObserveDeps, record: StoryRecord, number: number, delivery: Delivery): Promise<Partial<PartObservation>> {
  const part = record.parts.find((entry) => entry.number === number);
  const repo = record.repository === undefined ? undefined : parseRepoRef(record.repository);
  if (deps.host === undefined || repo === undefined || part?.pr === undefined) return {};
  const pr = await deps.host.readPullRequest(repo, part.pr.number);
  const info = await deps.host.repoInfo(repo);
  const checks = await deps.host.listChecks(repo, pr.headSha);
  const checkLogs: Record<string, string> = {};
  for (const check of checks.filter((entry) => entry.conclusion === 'failure')) checkLogs[check.id] = await deps.host.readCheckLog(repo, check, 200);
  const botReview = delivery.pushedAt === undefined ? undefined : await deps.host.latestBotReview(repo, pr.number, delivery.pushedAt);
  return { pr, requiredChecks: info.requiredChecks, requireUpToDate: info.requireUpToDate, checks, checkLogs, threads: await deps.host.listReviewThreads(repo, pr.number), ...(botReview === undefined ? {} : { botReview }) };
}

/** The facts of every part of a story. */
export async function observeParts(deps: PartObserveDeps, record: StoryRecord): Promise<Record<number, PartObservation>> {
  const result: Record<number, PartObservation> = {};
  for (const part of record.parts) {
    const subTaskKey = part.subTaskKey ?? `${record.key}-${String(part.number).padStart(2, '0')}`;
    const dir = deps.paths.subTaskDir(record.key, subTaskKey);
    const delivery = (await json<Delivery>(join(dir, 'delivery.json'))) ?? {};
    const tasks = z.array(PlanTaskSchema).safeParse(await json<unknown>(join(dir, 'tasks.json')));
    const plan = await readFile(join(dir, 'plan.md'), 'utf8').catch(() => undefined);
    const signals = await deps.tracker.readSignals(subTaskKey, part.expected ?? { status: '' }).catch(() => []);
    result[part.number] = {
      number: part.number,
      delivery,
      signals,
      host: deps.hostFacts,
      ...(plan !== undefined && tasks.success ? { plan: { plan, tasks: tasks.data } } : {}),
      ...(await prFacts(deps, record, part.number, delivery)),
    };
  }
  return result;
}
