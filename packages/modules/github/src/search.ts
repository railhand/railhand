import type { CodeSearchHit } from '@railhand/core-api';
import type { GithubClient } from './client.ts';

interface ApiSearchAnswer {
  items: { path: string; repository: { name: string; owner: { login: string } } }[];
}

/**
 * Searches code in the configured orgs (AC-1209.1). One request per org, because the search
 * does not combine several `org:` qualifiers reliably. Only the first 100 hits of each org are read.
 * Without orgs there is no request, because the search would cover the whole host.
 */
export async function searchCode(client: GithubClient, hostId: string, orgs: string[], query: string): Promise<CodeSearchHit[]> {
  if (orgs.length === 0) {
    client.ctx.logger.warn('searchCode needs codeHosts[].orgs. No search was made.', { hostId });
    return [];
  }
  const hits = new Map<string, CodeSearchHit>();
  for (const org of orgs) {
    const parameters = new URLSearchParams({ q: `${query} org:${org}`, per_page: '100' });
    const answer = await client.rest<ApiSearchAnswer>('GET', `/search/code?${parameters.toString()}`);
    for (const item of answer.items) {
      const repo = { hostId, owner: item.repository.owner.login, name: item.repository.name };
      hits.set(`${repo.owner}/${repo.name}:${item.path}`, { repo, path: item.path });
    }
  }
  return [...hits.values()];
}
