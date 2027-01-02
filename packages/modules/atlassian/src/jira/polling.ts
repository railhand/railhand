import type { StartRequest } from '@railhand/core-api';
import { isMine } from './ownership.ts';
import { readTracked, skipBadProperty } from './properties.ts';
import { kindOfType, readFields } from './read.ts';
import { labelJql, pollJql, searchAll } from './search.ts';
import type { JiraSession } from './session.ts';
import type { JiraIssue, JiraUser } from './types.ts';

interface ChangelogPage {
  values: { author?: JiraUser; created: string; items: { field: string; fromString?: string | null; toString?: string | null }[] }[];
  total?: number;
  isLast?: boolean;
}

function hasLabel(text: string | null | undefined, label: string): boolean {
  return (text ?? '').split(/\s+/).includes(label);
}

/** The user who added the label, from the change log. A label from the creation falls back to the reporter. */
async function labelAdder(session: JiraSession, issue: JiraIssue): Promise<string> {
  const label = session.jira.label;
  let adder: string | undefined;
  for (let start = 0; ; ) {
    const page = await session.client.jira<ChangelogPage>('GET', `/rest/api/3/issue/${encodeURIComponent(issue.key)}/changelog`, { query: { startAt: start, maxResults: 100 } });
    for (const entry of page.values) {
      const added = entry.items.some((item) => item.field === 'labels' && hasLabel(item.toString, label) && !hasLabel(item.fromString, label));
      if (added && entry.author !== undefined) adder = entry.author.accountId;
    }
    start += page.values.length;
    if (page.isLast === true || page.values.length === 0 || (page.total !== undefined && start >= page.total)) break;
  }
  return adder ?? issue.fields.reporter?.accountId ?? 'unknown';
}

/** True for a sub-task and for a story with a record. A story with a property but no record is still a start. */
async function isStarted(session: JiraSession, key: string): Promise<boolean> {
  const seen = session.tracked.get(key);
  if (seen?.kind === 'part' || seen?.recorded === true) return true;
  const property = await readTracked(session, key);
  return property?.kind === 'part' || (property?.kind === 'story' && property.record !== undefined);
}

/**
 * Finds the issues with the label and without a started story, with their owner (AC-1801.1). It writes nothing.
 * In `local` mode only the stories of `isMine` stay, and their owner is the configured account.
 * `acceptStart` writes the property before the engine saves the record. When that save fails, the property
 * has no record, and the issue must be a start again, or the story would be lost.
 */
export async function findStarts(session: JiraSession): Promise<StartRequest[]> {
  const issues = await searchAll(session, labelJql(session.jira.label), ['summary', 'issuetype', 'priority', 'reporter', 'assignee']);
  const me = await session.localAccountId();
  const starts: StartRequest[] = [];
  for (const issue of issues) {
    try {
      if (await isStarted(session, issue.key)) continue;
    } catch (error) {
      skipBadProperty(session, error);
      continue;
    }
    // `isStarted` has just read the property, so the session knows it.
    if (me !== undefined && !isMine(me, issue.fields.assignee?.accountId, session.tracked.get(issue.key))) continue;
    starts.push({
      ref: issue.key,
      key: issue.key,
      title: issue.fields.summary ?? issue.key,
      kind: kindOfType(session, issue.fields.issuetype?.name),
      owner: me ?? (await labelAdder(session, issue)),
      priority: await session.priorityOf(issue.fields.priority),
    });
  }
  return starts;
}

/** `isMine` for a story of the poll. `issue` is the search result of the story, and is missing when a sub-task changed. */
async function isMyStory(session: JiraSession, me: string, storyKey: string, issue: JiraIssue | undefined): Promise<boolean> {
  if (!session.tracked.has(storyKey)) await readTracked(session, storyKey);
  const { fields } = issue ?? (await readFields(session, storyKey, 'assignee'));
  return isMine(me, fields.assignee?.accountId, session.tracked.get(storyKey));
}

/**
 * One poll (AC-1801.2, AC-1801.3): one query for the changed issues, then only the small property of each.
 * A sub-task gives the key of its story. In `local` mode only the stories of `isMine` stay.
 * The full issue and its comments are read later by `readIssue`, only for the keys that this returns.
 */
export async function listChanged(session: JiraSession, sinceIso: string | undefined): Promise<string[]> {
  if (sinceIso !== undefined && Number.isNaN(Date.parse(sinceIso))) {
    throw session.ctx.error('permanent', `The time of the last poll is not a valid date: ${sinceIso}`, { sinceIso });
  }
  const zone = sinceIso === undefined ? undefined : (await session.myself()).timeZone;
  // A cut result would lose changes, because the caller moves the poll time on. So the page limit is an error here.
  const issues = await searchAll(session, pollJql(session.jira.label, sinceIso, zone), ['updated', 'assignee'], true);
  const me = await session.localAccountId();
  const keys = new Set<string>();
  for (const issue of issues) {
    try {
      const property = await readTracked(session, issue.key);
      if (property === undefined) continue;
      const storyKey = property.kind === 'part' ? property.storyKey : issue.key;
      if (keys.has(storyKey)) continue;
      if (me !== undefined && !(await isMyStory(session, me, storyKey, property.kind === 'part' ? undefined : issue))) continue;
      keys.add(storyKey);
    } catch (error) {
      skipBadProperty(session, error);
    }
  }
  return [...keys];
}
