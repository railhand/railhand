import { LINKS_PROPERTY, readLinks, writeProperty, type LinksProperty } from './properties.ts';
import { readFields } from './read.ts';
import type { JiraSession } from './session.ts';

/**
 * `IssueTracker.setBlockedBy`: makes sure that `key` is blocked by each issue of the list with a link of the type
 * `jira.subTask.linkType` (AC-1807.2). The keys of the links that the orchestrator made are kept in the issue
 * property `railhand-links`. Only these links are ever removed. A link of a person is never changed.
 */
export async function setBlockedBy(session: JiraSession, key: string, blockedBy: string[]): Promise<void> {
  const linkType = session.jira.subTask.linkType;
  const issue = await readFields(session, key, 'issuelinks');
  const ours = await readLinks(session, key);
  const existing = new Map<string, string>();
  for (const entry of issue.fields.issuelinks ?? []) {
    if (entry.type.name === linkType && entry.inwardIssue !== undefined) existing.set(entry.inwardIssue.key, entry.id);
  }
  const next = new Set(ours.filter((blocker) => existing.has(blocker)));
  for (const blocker of blockedBy) {
    if (existing.has(blocker)) continue;
    // OD-06, checked in a real Jira (TC-2213): the inward issue of the call is the issue that blocks, and the outward
    // issue is the one that waits. The waiting issue then shows "is blocked by" the blocker.
    // The call is sent once (D-47). A repeat after a lost answer finds the link in `existing` and skips it.
    await session.client.json('jira', 'POST', '/rest/api/3/issueLink', {
      body: { type: { name: linkType }, inwardIssue: { key: blocker }, outwardIssue: { key } },
      retries: 0,
    });
    next.add(blocker);
  }
  for (const blocker of ours) {
    const id = existing.get(blocker);
    if (id !== undefined && !blockedBy.includes(blocker)) {
      // HTTP 404 means that the link is gone already, for example after a repeated DELETE whose first answer was lost.
      await session.client.jsonOrUndefined('jira', 'DELETE', `/rest/api/3/issueLink/${encodeURIComponent(id)}`);
      next.delete(blocker);
    }
  }
  const after = [...next];
  if (after.length !== ours.length || after.some((blocker, index) => blocker !== ours[index])) {
    await writeProperty(session, key, LINKS_PROPERTY, { schemaVersion: 1, blockedBy: after } satisfies LinksProperty);
  }
}
