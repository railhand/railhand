import type { JiraSession } from './session.ts';
import type { JiraIssue, SearchAnswer } from './types.ts';

const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const OVERLAP_MS = 5 * 60 * 1000;

/**
 * A search without a time filter leaves out sub-tasks (AC-1802.8). A sub-task is not a story, and each story has several of them,
 * so they fill the pages first. A poll with a time filter keeps them, because a changed sub-task gives its story.
 */
const NO_SUB_TASKS = 'issuetype not in subTaskIssueTypes()';

/** Quotes a text for JQL. */
export function jqlText(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** The JQL of all stories with the label, newest first. `findStarts` and `listActive` use it. */
export function labelJql(label: string): string {
  return `labels = ${jqlText(label)} AND ${NO_SUB_TASKS} ORDER BY created DESC`;
}

/** Formats a time as `YYYY-MM-DD HH:mm` in a time zone, the format of JQL date values (AC-1801.2). */
export function formatForJql(time: Date, timeZone: string | undefined): string {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone ?? 'UTC',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const parts = Object.fromEntries(format.formatToParts(time).map((part) => [part.type, part.value]));
  return `${String(parts.year)}-${String(parts.month)}-${String(parts.day)} ${String(parts.hour)}:${String(parts.minute)}`;
}

/**
 * The JQL of one poll: the label, and after the first poll the time of the last successful poll
 * minus 5 minutes, in the time zone of the user (AC-1801.2). The first poll reads the oldest stories first, because they are
 * the most likely to be finished, and it moves those out of the search also when it reaches the page limit (AC-1802.9).
 */
export function pollJql(label: string, sinceIso: string | undefined, timeZone: string | undefined): string {
  const base = `labels = ${jqlText(label)}`;
  if (sinceIso === undefined) return `${base} AND ${NO_SUB_TASKS} ORDER BY created ASC`;
  const from = new Date(Date.parse(sinceIso) - OVERLAP_MS);
  return `${base} AND updated >= ${jqlText(formatForJql(from, timeZone))}`;
}

/** Follows `nextPageToken` until the last page. `cut` is true when the page limit ended the reading before that. */
export async function searchPages(session: JiraSession, jql: string, fields: string[]): Promise<{ issues: JiraIssue[]; cut: boolean }> {
  const issues: JiraIssue[] = [];
  let token: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const answer: SearchAnswer = await session.client.jira<SearchAnswer>('POST', '/rest/api/3/search/jql', {
      body: { jql, fields, maxResults: PAGE_SIZE, ...(token === undefined ? {} : { nextPageToken: token }) },
    });
    issues.push(...session.client.list<JiraIssue>(answer, 'issues'));
    token = answer.nextPageToken;
    if (token === undefined || answer.isLast === true) return { issues, cut: false };
  }
  return { issues, cut: true };
}

/** The error of a search whose result would be incomplete because of the page limit. */
export function pageLimitError(session: JiraSession, jql: string): Error {
  const limit = MAX_PAGES * PAGE_SIZE;
  return session.ctx.error('transient', `The Jira search has more than ${String(limit)} issues. Reading stopped at the page limit, so the result would be incomplete.`, { jql, limit });
}

/** Runs a JQL search. At the page limit the result is cut. With `failAtLimit` this is an error. Without it only a warning is logged. */
export async function searchAll(session: JiraSession, jql: string, fields: string[], failAtLimit = false): Promise<JiraIssue[]> {
  const { issues, cut } = await searchPages(session, jql, fields);
  if (!cut) return issues;
  if (failAtLimit) throw pageLimitError(session, jql);
  session.ctx.logger.warn('Stopped reading search pages at the page limit', { jql, maxPages: MAX_PAGES });
  return issues;
}
