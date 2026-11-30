import type { RepoRef } from '@railhand/core-api';
import { repoPath, type GithubClient } from './client.ts';
import { getPull } from './pulls.ts';

/** The reviewers of the config entry. They are used when the call gives no reviewer. */
export interface ConfiguredReviewers {
  reviewers: string[];
  reviewerTeams: string[];
}

/** A team can be written as `org/slug`. GitHub wants the slug only. */
function teamSlug(team: string): string {
  return team.slice(team.lastIndexOf('/') + 1);
}

/**
 * Requests reviewers (AC-1204.4). With empty lists in the call, the lists of the config are used.
 * With no reviewer at all there is no API call, so GitHub uses CODEOWNERS.
 * The author of the pull request is removed, because GitHub refuses the whole request otherwise
 * (in local mode the person and the orchestrator can use the same login).
 */
export async function requestReviewers(
  client: GithubClient,
  repo: RepoRef,
  n: number,
  users: string[],
  teams: string[],
  configured: ConfiguredReviewers,
): Promise<void> {
  const useConfig = users.length === 0 && teams.length === 0;
  let wantedUsers = useConfig ? configured.reviewers : users;
  const wantedTeams = (useConfig ? configured.reviewerTeams : teams).map(teamSlug);
  if (wantedUsers.length === 0 && wantedTeams.length === 0) return;
  if (wantedUsers.length > 0) {
    const author = (await getPull(client, repo, n)).user?.login.toLowerCase();
    wantedUsers = wantedUsers.filter((login) => login.toLowerCase() !== author);
  }
  if (wantedUsers.length === 0 && wantedTeams.length === 0) return;
  const body: Record<string, string[]> = {};
  if (wantedUsers.length > 0) body.reviewers = wantedUsers;
  if (wantedTeams.length > 0) body.team_reviewers = wantedTeams;
  await client.rest('POST', `${repoPath(repo)}/pulls/${String(n)}/requested_reviewers`, body);
}
