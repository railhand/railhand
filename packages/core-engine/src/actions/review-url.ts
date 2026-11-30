import type { CodeHost, RepoRef } from '@railhand/core-api';

/** The code host that accepts a pull request URL, with the parsed repository and number (AC-303.2). */
export function hostOfUrl(hosts: readonly CodeHost[], url: string): { host: CodeHost; repo: RepoRef; number: number } | undefined {
  for (const host of hosts) {
    const parsed = host.parsePullRequestUrl(url);
    if (parsed !== undefined) return { host, repo: parsed.repo, number: parsed.number };
  }
  return undefined;
}
