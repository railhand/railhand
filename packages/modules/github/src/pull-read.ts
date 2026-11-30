import type { PrCommit, PrFile, PullRequestDetails, RepoRef } from '@railhand/core-api';
import { repoPath, type GithubClient } from './client.ts';
import { getPull, toPullRequest } from './pulls.ts';
import type { ApiCommit, ApiFile } from './types.ts';

const FILE_STATUS: Record<string, PrFile['status']> = {
  added: 'added',
  copied: 'added',
  removed: 'removed',
  renamed: 'renamed',
  modified: 'modified',
  changed: 'modified',
  unchanged: 'modified',
};

function toFile(file: ApiFile): PrFile {
  return {
    path: file.filename,
    status: FILE_STATUS[file.status] ?? 'modified',
    additions: file.additions,
    deletions: file.deletions,
    ...(file.patch === undefined ? {} : { patch: file.patch }),
    ...(file.previous_filename === undefined ? {} : { previousPath: file.previous_filename }),
  };
}

function toCommit(commit: ApiCommit): PrCommit {
  const author = commit.author?.login ?? commit.commit.author?.name;
  return { sha: commit.sha, message: commit.commit.message, ...(author === undefined ? {} : { author }) };
}

/**
 * Reads a pull request with its commits and all files with their patch (AC-1204.3).
 * `mergeable_state` `dirty` means a conflict and `behind` means behind. The state `unknown`
 * (GitHub still computes it) counts as mergeable and not behind, so a later read gives the final value.
 */
export async function readPullRequest(client: GithubClient, repo: RepoRef, n: number): Promise<PullRequestDetails> {
  const pull = await getPull(client, repo, n);
  const base = `${repoPath(repo)}/pulls/${String(n)}`;
  const files = await client.paged<ApiFile>(`${base}/files?per_page=100`);
  const commits = await client.paged<ApiCommit>(`${base}/commits?per_page=100`);
  const state = pull.mergeable_state ?? 'unknown';
  return {
    ...toPullRequest(pull),
    merged: pull.merged === true,
    mergeable: state !== 'dirty',
    behind: state === 'behind',
    mergeableState: state,
    body: pull.body ?? '',
    headRepo: pull.head.repo?.full_name ?? '',
    labels: (pull.labels ?? []).map((label) => label.name),
    files: files.map(toFile),
    commits: commits.map(toCommit),
  };
}
