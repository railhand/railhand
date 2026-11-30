import type { JiraSession } from '../jira/session.ts';

/** One status (content state) of a Confluence space. */
export interface SpaceState {
  id: string;
  name: string;
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The statuses that the space offers (`GET /rest/api/space/{key}/state`). */
export async function spaceStates(session: JiraSession, spaceKey: string): Promise<SpaceState[]> {
  const states = await session.client.json<{ id: number | string; name: string }[]>('confluence', 'GET', `/rest/api/space/${encodeURIComponent(spaceKey)}/state`);
  return states.map((state) => ({ id: String(state.id), name: state.name }));
}

/** The three status names of `confluence.status`. */
export function statusNames(session: JiraSession): { key: 'review' | 'approved' | 'changes'; name: string }[] {
  const { status } = session.config.confluence;
  return [
    { key: 'review', name: status.review },
    { key: 'approved', name: status.approved },
    { key: 'changes', name: status.changes },
  ];
}

/** The problems of the status names: a name that the space does not have (AC-1808.4, D-23). Empty when all exist. */
export async function checkStatusNames(session: JiraSession, spaceKey: string): Promise<string[]> {
  const states = await spaceStates(session, spaceKey);
  return statusNames(session)
    .filter((wanted) => !states.some((state) => same(state.name, wanted.name)))
    .map((wanted) => `The Confluence status "${wanted.name}" (confluence.status.${wanted.key}) does not exist in the space ${spaceKey}. Add it in the space settings or change the name.`);
}

/** Sets the status of a page by name (AC-1808.2). A name that the space does not have is a `permanent` error. A page that has the status already is not written again, because each write makes a page version. */
export async function setPageStatus(session: JiraSession, pageId: string, spaceKey: string, name: string): Promise<void> {
  const found = (await spaceStates(session, spaceKey)).find((state) => same(state.name, name));
  if (found === undefined) throw session.ctx.error('permanent', `The Confluence status "${name}" does not exist in the space ${spaceKey}. Run "railhand atlassian check-workflow".`, { status: name });
  const current = await readPageStatus(session, pageId);
  if (current !== undefined && same(current, found.name)) return;
  await session.client.json('confluence', 'PUT', `/rest/api/content/${encodeURIComponent(pageId)}/state`, { query: { status: 'current' }, body: { id: Number(found.id) } });
}

/** The name of the status of a page, or `undefined` when it has none. */
export async function readPageStatus(session: JiraSession, pageId: string): Promise<string | undefined> {
  const answer = await session.client.json<{ contentState?: { name?: string } | null }>('confluence', 'GET', `/rest/api/content/${encodeURIComponent(pageId)}/state`, { query: { status: 'current' } });
  return answer.contentState?.name;
}

/** Which of the three decisions a status name means (AC-1808.3). */
export function decisionOf(session: JiraSession, name: string | undefined): 'pending' | 'approved' | 'changes-requested' {
  if (name === undefined) return 'pending';
  const { status } = session.config.confluence;
  if (same(name, status.approved)) return 'approved';
  if (same(name, status.changes)) return 'changes-requested';
  return 'pending';
}
