import type { StartRequest } from '@railhand/core-api';
import { readTracked } from './properties.ts';
import { kindOfType } from './read.ts';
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

/**
 * Skips an issue whose property `railhand` has a newer `schemaVersion` or a shape that the module does not know (AC-1802.4, OD-09).
 * The poll writes a warning that names the issue and goes on, so one bad property does not stop the other stories.
 * Another error is thrown again.
 */
function skipBadProperty(session: JiraSession, error: unknown): void {
  if (!session.ctx.isOrchError(error) || error.kind !== 'permanent' || typeof error.details?.property !== 'string') throw error;
  const { property } = error.details;
  session.ctx.logger.warn('The issue is skipped because its property cannot be read. Fix or remove the property by hand', { key: error.details.key, property, reason: error.message });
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
 * `acceptStart` writes the property before the engine saves the record. When that save fails, the property
 * has no record, and the issue must be a start again, or the story would be lost.
 */
export async function findStarts(session: JiraSession): Promise<StartRequest[]> {
  const issues = await searchAll(session, labelJql(session.jira.label), ['summary', 'issuetype', 'priority', 'reporter']);
  const local = session.ctx.mode === 'local';
  const me = local ? await session.configuredAccountId() : undefined;
  const starts: StartRequest[] = [];
  for (const issue of issues) {
    try {
      if (await isStarted(session, issue.key)) continue;
    } catch (error) {
      skipBadProperty(session, error);
      continue;
    }
    const owner = await labelAdder(session, issue);
    if (me !== undefined && owner !== me) continue;
    starts.push({
      ref: issue.key,
      key: issue.key,
      title: issue.fields.summary ?? issue.key,
      kind: kindOfType(session, issue.fields.issuetype?.name),
      owner,
      priority: await session.priorityOf(issue.fields.priority),
    });
  }
  return starts;
}

async function ownerOfStory(session: JiraSession, key: string): Promise<string | undefined> {
  const known = session.tracked.get(key) ?? (await readTracked(session, key).then(() => session.tracked.get(key)));
  return known?.kind === 'story' ? known.owner : undefined;
}

/**
 * One poll (AC-1801.2, AC-1801.3): one query for the changed issues, then only the small property of each.
 * A sub-task gives the key of its story. In `local` mode only stories of the configured user stay.
 * The full issue and its comments are read later by `readIssue`, only for the keys that this returns.
 */
export async function listChanged(session: JiraSession, sinceIso: string | undefined): Promise<string[]> {
  if (sinceIso !== undefined && Number.isNaN(Date.parse(sinceIso))) {
    throw session.ctx.error('permanent', `The time of the last poll is not a valid date: ${sinceIso}`, { sinceIso });
  }
  const zone = sinceIso === undefined ? undefined : (await session.myself()).timeZone;
  // A cut result would lose changes, because the caller moves the poll time on. So the page limit is an error here.
  const issues = await searchAll(session, pollJql(session.jira.label, sinceIso, zone), ['updated'], true);
  const me = session.ctx.mode === 'local' ? await session.configuredAccountId() : undefined;
  const keys = new Set<string>();
  for (const issue of issues) {
    try {
      const property = await readTracked(session, issue.key);
      if (property === undefined) continue;
      const storyKey = property.kind === 'part' ? property.storyKey : issue.key;
      if (me !== undefined && (await ownerOfStory(session, storyKey)) !== me) continue;
      keys.add(storyKey);
    } catch (error) {
      skipBadProperty(session, error);
    }
  }
  return [...keys];
}
