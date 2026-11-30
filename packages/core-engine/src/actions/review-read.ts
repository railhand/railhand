import { OrchError, formatRepoRef } from '@railhand/core-api';
import type { CodeHost, PullRequestDetails, RepoRef, StoryRecord } from '@railhand/core-api';
import type { ReviewReadAction } from '../workflow/review-actions.ts';
import type { ExecContext } from './context.ts';
import { saveOutcome } from './outcomes.ts';
import { checkoutsOf } from './checkout-folder.ts';
import { checkoutPullRequest } from './review-checkout.ts';
import { writeFacts, writeStoryText } from './review-files.ts';
import type { ReviewCheckFact, ReviewFacts } from './review-files.ts';

const ISSUE_KEY = /\b[A-Za-z][A-Za-z0-9]+-\d+\b/g;
/** The most issues that are read. */
const MAX_ISSUES = 5;
/** The most keys that are tried. Text of a stranger can have many false keys like `UTF-8`, and each try is a read with the tracker account. */
const MAX_TRIES = 20;
const NO_ISSUE = 'No linked issue was found. This review uses the text of the pull request and the text of the review request.';

/** The issue keys in the title, the branch, the body and the commit messages (AC-320.2), at most `MAX_TRIES`. The key of the review request itself is left out. */
export function issueKeysOf(pr: PullRequestDetails, ownKey: string): string[] {
  const texts = [pr.title, pr.headBranch, pr.body, ...pr.commits.map((commit) => commit.message)];
  const keys = texts.flatMap((text) => text.match(ISSUE_KEY) ?? []).map((key) => key.toUpperCase());
  return [...new Set(keys)].filter((key) => key !== ownKey.toUpperCase()).slice(0, MAX_TRIES);
}

/** Reads the keys one by one and stops after `MAX_ISSUES` issues that were read. A key that cannot be read is skipped and does not count. */
async function readIssues(ctx: ExecContext, keys: readonly string[]): Promise<{ key: string; title: string; text: string }[]> {
  const found: { key: string; title: string; text: string }[] = [];
  for (const key of keys) {
    if (found.length >= MAX_ISSUES) break;
    const issue = await ctx.ports.tracker.readIssue(key).catch(() => undefined);
    if (issue !== undefined) found.push({ key: issue.key, title: issue.title, text: issue.text });
  }
  return found;
}

function storyText(pr: PullRequestDetails, issues: readonly { key: string; title: string; text: string }[], own: { title: string; text: string }): string {
  const linked = issues.length === 0 ? NO_ISSUE : issues.map((issue) => `### ${issue.key}: ${issue.title}\n\n${issue.text}`).join('\n\n');
  return [`# Pull request: ${pr.title}`, `Branch ${pr.headBranch} into ${pr.baseBranch}`, '## Description of the pull request', pr.body === '' ? '(empty)' : pr.body, '## Linked issues', linked, `## The review request: ${own.title}`, own.text].join('\n\n');
}

async function checksOf(host: CodeHost, repo: RepoRef, pr: PullRequestDetails, required: readonly string[]): Promise<ReviewCheckFact[]> {
  const runs = await host.listChecks(repo, pr.headSha);
  return runs.map((run) => ({ name: run.name, status: run.status, ...(run.conclusion === undefined ? {} : { conclusion: run.conclusion }), required: required.includes(run.name) }));
}

function target(ctx: ExecContext, record: StoryRecord): { host: CodeHost; repo: RepoRef; number: number } {
  const found = record.pullRequestUrl === undefined ? undefined : ctx.ports.codeHostOfUrl?.(record.pullRequestUrl);
  if (found === undefined) throw new OrchError('permanent', `No configured code host accepts the pull request URL of ${record.key}`, { system: 'code-host' });
  return found;
}

/**
 * Reads the pull request of a review request: title, body, branches, head, files with patches, commits, required checks and issues (AC-320.1, AC-320.2).
 * A closed or merged pull request gives an outcome with `stopped`. Otherwise the head goes into its own checkout (AC-320.3).
 * The target repository of the story becomes the repository of the pull request.
 */
export async function reviewRead(ctx: ExecContext, action: ReviewReadAction): Promise<void> {
  const record = await ctx.load(action.storyKey);
  const { host, repo, number } = target(ctx, record);
  const pr = await host.readPullRequest(repo, number);
  const base = { id: `${action.storyKey}:review-read:${String(action.round)}`, promptId: 'review-read', round: action.round, step: 'review-read' as const, ok: true as const };
  const storyDir = ctx.paths.storyDir(action.storyKey);
  if (pr.state === 'closed' || pr.merged) {
    const reason = `The pull request is ${pr.merged ? 'merged' : 'closed'}, so there is nothing to review.`;
    await saveOutcome(storyDir, { ...base, stopped: reason, headSha: pr.headSha, noIssue: true }, ctx.clock.now());
    return;
  }
  const repository = formatRepoRef(repo);
  const info = await host.repoInfo(repo);
  const gitEnv = await host.gitAuthEnv(repo);
  const checkout = await checkoutPullRequest({ workDir: ctx.options.workDir, ...checkoutsOf(ctx.options), storyKey: action.storyKey, cloneUrl: info.cloneUrl, defaultBranch: info.defaultBranch, baseBranch: pr.baseBranch, number, env: gitEnv });
  const issueKeys = issueKeysOf(pr, record.key);
  const issues = await readIssues(ctx, issueKeys);
  const own = await ctx.ports.tracker.readIssue(record.key);
  const facts: ReviewFacts = { url: pr.url, repository, number, title: pr.title, headSha: pr.headSha, headBranch: pr.headBranch, baseBranch: pr.baseBranch, checkout, files: pr.files, checks: await checksOf(host, repo, pr, info.requiredChecks), issueKeys: issues.map((issue) => issue.key) };
  await writeFacts(storyDir, facts);
  await writeStoryText(storyDir, storyText(pr, issues, own));
  await ctx.update(action.storyKey, (current) => {
    current.repository = repository;
  });
  await saveOutcome(storyDir, { ...base, headSha: pr.headSha, noIssue: issues.length === 0 }, ctx.clock.now());
  await ctx.runLog(action.storyKey).append({ kind: 'review-read', storyKey: action.storyKey, pullRequest: pr.url, headSha: pr.headSha, files: pr.files.length, issues: issues.map((issue) => issue.key) });
}
