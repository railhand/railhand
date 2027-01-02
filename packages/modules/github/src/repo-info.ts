import type { RepoInfo, RepoRef } from '@railhand/core-api';
import { repoPath, type GithubClient } from './client.ts';

interface ApiRepo {
  default_branch: string;
  clone_url?: string;
}

interface ApiProtection {
  required_status_checks?: { strict?: boolean; contexts?: string[]; checks?: { context: string }[] } | null;
}

interface ApiRule {
  type: string;
  parameters?: {
    strict_required_status_checks_policy?: boolean;
    required_status_checks?: { context: string }[];
  };
}

interface Required {
  checks: string[];
  strict: boolean;
}

/**
 * GitHub can refuse a request for a secondary rate limit with a 403 that has no `Retry-After` and still has requests left.
 * `ctx.http` cannot see that it is a rate limit, and only the text of the answer says so.
 */
const SECONDARY_LIMIT = /secondary rate limit|abuse detection/i;
/** GitHub asks for a wait of at least one minute when it names no time. */
const SECONDARY_LIMIT_WAIT_MS = 60_000;

/** Removes user and password from a URL. */
function withoutCredentials(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return url;
  }
}

/**
 * The answer for a failed read of the protection or of the rules (AC-1203.1). A 404, and a 403 that is not a rate limit,
 * mean no required checks. Every other failure is thrown, because an empty list would let a pull request pass too early.
 */
function noRequiredChecks(client: GithubClient, error: unknown, warning: string, branch: string): Required {
  const none: Required = { checks: [], strict: false };
  const status = client.statusOf(error);
  if (status === 404) return none;
  // A 403 with a wait time in the headers is already `transient`.
  if (status !== 403 || !client.ctx.isOrchError(error) || error.kind === 'transient') throw error;
  const text = error.details?.responseText;
  if (typeof text === 'string' && SECONDARY_LIMIT.test(text)) {
    const limited = client.ctx.error('transient', 'GitHub refused the request because of a secondary rate limit.');
    throw Object.assign(limited, { retryAfterMs: SECONDARY_LIMIT_WAIT_MS });
  }
  client.ctx.logger.warn(warning, { branch });
  return none;
}

/** Reads the branch protection. A missing or hidden protection gives no required checks. */
async function fromProtection(client: GithubClient, repo: RepoRef, branch: string): Promise<Required> {
  const path = `${repoPath(repo)}/branches/${encodeURIComponent(branch)}/protection`;
  try {
    const protection = await client.rest<ApiProtection>('GET', path);
    const required = protection.required_status_checks;
    const names = [...(required?.contexts ?? []), ...(required?.checks ?? []).map((check) => check.context)];
    return { checks: names, strict: required?.strict === true };
  } catch (error) {
    return noRequiredChecks(client, error, 'Cannot read the branch protection (admin rights are needed). Required checks may be incomplete.', branch);
  }
}

/** Reads the rules that apply to the branch (rulesets). */
async function fromRules(client: GithubClient, repo: RepoRef, branch: string): Promise<Required> {
  try {
    const rules = await client.paged<ApiRule>(`${repoPath(repo)}/rules/branches/${encodeURIComponent(branch)}?per_page=100`);
    const checks: string[] = [];
    let strict = false;
    for (const rule of rules) {
      if (rule.type !== 'required_status_checks') continue;
      checks.push(...(rule.parameters?.required_status_checks ?? []).map((check) => check.context));
      strict ||= rule.parameters?.strict_required_status_checks_policy === true;
    }
    return { checks, strict };
  } catch (error) {
    // Private repos without GitHub Pro, or tokens without Administration, answer 403 here.
    return noRequiredChecks(client, error, 'Cannot read the branch rules. Required checks may be incomplete.', branch);
  }
}

/** `repoInfo` (AC-1203.1): default branch, clone URL, required checks and the up to date rule. */
export async function readRepoInfo(client: GithubClient, repo: RepoRef): Promise<RepoInfo> {
  const info = await client.rest<ApiRepo>('GET', repoPath(repo));
  const protection = await fromProtection(client, repo, info.default_branch);
  const rules = await fromRules(client, repo, info.default_branch);
  const cloneUrl = info.clone_url ?? `${client.site.webOrigin}/${repo.owner}/${repo.name}.git`;
  return {
    defaultBranch: info.default_branch,
    cloneUrl: withoutCredentials(cloneUrl),
    requiredChecks: [...new Set([...protection.checks, ...rules.checks])],
    requireUpToDate: protection.strict || rules.strict,
  };
}
