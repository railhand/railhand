import type { CheckConclusion, CheckRun, CheckStatus, RepoRef } from '@railhand/core-api';
import { repoPath, type GithubClient } from './client.ts';
import type { ApiCheckRun, ApiStatus } from './types.ts';

const ACTIONS_JOB_URL = /\/actions\/runs\/\d+(?:\/job\/(\d+))?/;
const CONCLUSIONS: Record<string, CheckConclusion> = {
  success: 'success',
  failure: 'failure',
  startup_failure: 'failure',
  neutral: 'neutral',
  cancelled: 'cancelled',
  skipped: 'skipped',
  timed_out: 'timed_out',
  action_required: 'action_required',
  stale: 'stale',
};

/** How many job logs are kept, and the longest text that is kept. The oldest log is removed first. */
const MAX_KEPT_LOGS = 100;
const MAX_KEPT_CHARS = 500_000;

/**
 * The last lines of job logs that were read, by log path and line count. The engine asks for the log of each failed check
 * at every observation. The log of a completed job does not change, and a new run of a job has a new ID.
 */
export type KeptLogs = Map<string, string>;

function keepLog(kept: KeptLogs, key: string, text: string): void {
  if (text.length > MAX_KEPT_CHARS) return;
  if (kept.size >= MAX_KEPT_LOGS) kept.delete(kept.keys().next().value ?? key);
  kept.set(key, text);
}

function toStatus(status: string): CheckStatus {
  if (status === 'completed' || status === 'in_progress') return status;
  return 'queued';
}

function fromRun(run: ApiCheckRun): CheckRun {
  const status = toStatus(run.status);
  const conclusion = run.conclusion === null || run.conclusion === undefined ? undefined : CONCLUSIONS[run.conclusion];
  const url = run.details_url ?? run.html_url ?? undefined;
  return {
    id: String(run.id),
    name: run.name,
    status,
    ...(status === 'completed' ? { conclusion: conclusion ?? 'neutral' } : {}),
    ...(url === undefined ? {} : { url }),
    source: 'check-run',
  };
}

function fromStatus(entry: ApiStatus): CheckRun {
  const done = entry.state === 'success' || entry.state === 'failure' || entry.state === 'error';
  return {
    id: String(entry.id),
    name: entry.context,
    status: done ? 'completed' : 'in_progress',
    ...(done ? { conclusion: entry.state === 'success' ? ('success' as const) : ('failure' as const) } : {}),
    ...(entry.target_url === null || entry.target_url === undefined ? {} : { url: entry.target_url }),
    source: 'status',
  };
}

/** Check runs and commit statuses of one commit as one list (AC-1205.1). */
export async function listChecks(client: GithubClient, repo: RepoRef, sha: string): Promise<CheckRun[]> {
  const base = `${repoPath(repo)}/commits/${encodeURIComponent(sha)}`;
  const runs = await client.pagedIn<ApiCheckRun>(`${base}/check-runs?per_page=100`, 'check_runs');
  const statuses = await client.pagedIn<ApiStatus>(`${base}/status?per_page=100`, 'statuses');
  return [...runs.map(fromRun), ...statuses.map(fromStatus)];
}

/**
 * The last `maxLines` lines of the log of a GitHub Actions job (AC-1205.2).
 * The end of a log holds the error, so the tail is returned.
 * Checks of other CI systems and logs that are gone give an empty text.
 * The text of a completed job is kept in `kept`, so the log is downloaded once.
 */
export async function readCheckLog(client: GithubClient, repo: RepoRef, check: CheckRun, maxLines: number, kept: KeptLogs): Promise<string> {
  if (maxLines <= 0 || check.source !== 'check-run') return '';
  const match = ACTIONS_JOB_URL.exec(check.url ?? '');
  if (match === null) return '';
  const path = `${repoPath(repo)}/actions/jobs/${encodeURIComponent(match[1] ?? check.id)}/logs`;
  const key = `${path} ${String(maxLines)}`;
  const known = kept.get(key);
  if (known !== undefined) return known;
  try {
    const log = await client.text(path);
    const tail = log.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').slice(-maxLines).join('\n');
    if (check.status === 'completed') keepLog(kept, key, tail);
    return tail;
  } catch (error) {
    const status = client.statusOf(error);
    if (status === 404 || status === 410) return '';
    throw error;
  }
}
