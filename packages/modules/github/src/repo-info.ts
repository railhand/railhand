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

/** Reads the branch protection. A missing or hidden protection gives no required checks. */
async function fromProtection(client: GithubClient, repo: RepoRef, branch: string): Promise<Required> {
  const path = `${repoPath(repo)}/branches/${encodeURIComponent(branch)}/protection`;
  try {
    const protection = await client.rest<ApiProtection>('GET', path);
    const required = protection.required_status_checks;
    const names = [...(required?.contexts ?? []), ...(required?.checks ?? []).map((check) => check.context)];
    return { checks: names, strict: required?.strict === true };
  } catch (error) {
    const status = client.statusOf(error);
    if (status === 404) return { checks: [], strict: false };
    const transient = client.ctx.isOrchError(error) && error.kind === 'transient';
    if (status === 403 && !transient) {
      client.ctx.logger.warn('Cannot read the branch protection (admin rights are needed). Required checks may be incomplete.', { branch });
      return { checks: [], strict: false };
    }
    throw error;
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
    const status = client.statusOf(error);
    if (status === 404) return { checks: [], strict: false };
    const transient = client.ctx.isOrchError(error) && error.kind === 'transient';
    // Private repos without GitHub Pro, or tokens without Administration, answer 403 here.
    if (status === 403 && !transient) {
      client.ctx.logger.warn('Cannot read the branch rules. Required checks may be incomplete.', { branch });
      return { checks: [], strict: false };
    }
    throw error;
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
