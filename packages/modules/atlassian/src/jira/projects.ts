import type { AtlassianClient } from '../client.ts';
import type { ProjectIssueType } from './session.ts';

/** The page size of the project search. */
const PAGE_SIZE = 50;
/** At most 40 pages are read, so at most 2000 projects (AC-1811.6). */
const MAX_PAGES = 40;

interface ProjectPage {
  values?: { key?: string }[];
  isLast?: boolean;
}

/**
 * The keys of the projects of the site, sorted by key (`GET /rest/api/3/project/search`, AC-1811.6). It reads at most
 * 40 pages of 50 projects. Only `GET` requests are sent, and the `signal` stops the call.
 */
export async function listProjects(client: AtlassianClient, signal: AbortSignal): Promise<string[]> {
  const keys: string[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = await client.jira<ProjectPage>('GET', '/rest/api/3/project/search', {
      query: { maxResults: PAGE_SIZE, startAt: page * PAGE_SIZE, orderBy: 'key' },
      signal,
    });
    const values = client.list<{ key?: string }>(answer, 'values');
    for (const value of values) {
      if (typeof value.key === 'string' && value.key !== '') keys.push(value.key);
    }
    if (answer.isLast === true || values.length === 0) break;
  }
  return [...new Set(keys)].sort();
}

/** The statuses of each issue type of a project (`GET /rest/api/3/project/{key}/statuses`). It does not use the cache of the session. */
export function readStatuses(client: AtlassianClient, project: string, signal: AbortSignal): Promise<ProjectIssueType[]> {
  return client.jira<ProjectIssueType[]>('GET', `/rest/api/3/project/${encodeURIComponent(project)}/statuses`, { signal });
}

/** The permissions of the user in a project, by permission ID (`GET /rest/api/3/mypermissions`). */
export async function readPermissions(
  client: AtlassianClient,
  project: string,
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<Record<string, boolean>> {
  const answer = await client.jira<{ permissions?: Record<string, { havePermission?: boolean }> }>('GET', '/rest/api/3/mypermissions', {
    query: { projectKey: project, permissions: ids.join(',') },
    ...(signal === undefined ? {} : { signal }),
  });
  const permissions: Record<string, boolean> = {};
  for (const id of ids) permissions[id] = answer.permissions?.[id]?.havePermission === true;
  return permissions;
}
