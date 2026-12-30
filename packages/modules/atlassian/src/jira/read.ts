import type { Issue, IssueComment, IssueLink, StoryKind } from '@railhand/core-api';
import { adfToMarkdown } from './adf-read.ts';
import { HISTORY_FILE } from './properties.ts';
import type { JiraSession } from './session.ts';
import { toUtcIso, trackerUser, type JiraComment, type JiraIssue } from './types.ts';
import { findStatus } from './workflow.ts';

/** `bug` for an issue type of `jira.bugIssueTypes` (without case), else `feature`. */
export function kindOfType(session: JiraSession, typeName: string | undefined): StoryKind {
  const bugs = session.jira.bugIssueTypes.map((name) => name.toLowerCase());
  return typeName !== undefined && bugs.includes(typeName.toLowerCase()) ? 'bug' : 'feature';
}

const ISSUE_FIELDS = 'summary,description,issuetype,status,priority,reporter,assignee,labels,attachment,issuelinks,updated,parent';

/** Reads all comments of an issue, oldest first. */
export async function readComments(session: JiraSession, key: string): Promise<JiraComment[]> {
  const comments: JiraComment[] = [];
  for (let start = 0; ; ) {
    const page = await session.client.jira<{ total?: number }>('GET', `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, {
      query: { startAt: start, maxResults: 100, orderBy: 'created' },
    });
    const items = session.client.list<JiraComment>(page, 'comments');
    comments.push(...items);
    start += items.length;
    if (items.length === 0 || start >= (page.total ?? 0)) return comments;
  }
}

/** Reads an issue with its fields (one call). */
export function readFields(session: JiraSession, key: string, fields: string = ISSUE_FIELDS): Promise<JiraIssue> {
  return session.client.jira<JiraIssue>('GET', `/rest/api/3/issue/${encodeURIComponent(key)}`, { query: { fields } });
}

function linksOf(session: JiraSession, issue: JiraIssue): IssueLink[] {
  const links: IssueLink[] = [];
  for (const entry of issue.fields.issuelinks ?? []) {
    const other = entry.inwardIssue ?? entry.outwardIssue;
    if (other === undefined) continue;
    const relation = entry.inwardIssue === undefined ? entry.type.outward : entry.type.inward;
    links.push({
      url: `${session.siteUrl}/browse/${other.key}`,
      key: other.key,
      ...(relation === undefined ? {} : { relation }),
      ...(other.fields?.summary === undefined ? {} : { title: other.fields.summary }),
    });
  }
  return links;
}

async function remoteLinks(session: JiraSession, key: string): Promise<IssueLink[]> {
  const list = await session.client.jsonOrUndefined<{ object?: { url?: string; title?: string } }[]>('jira', 'GET', `/rest/api/3/issue/${encodeURIComponent(key)}/remotelink`);
  return (list ?? []).flatMap((entry) => (entry.object?.url === undefined ? [] : [{ url: entry.object.url, ...(entry.object.title === undefined ? {} : { title: entry.object.title }) }]));
}

function commentOf(comment: JiraComment): IssueComment {
  return { id: comment.id, ...(comment.author === undefined ? {} : { author: trackerUser(comment.author) }), body: adfToMarkdown(comment.body), created: toUtcIso(comment.created) };
}

/** Reads the text, comments, links, attachments and facts of one issue (`IssueTracker.readIssue`). */
export async function readIssue(session: JiraSession, key: string): Promise<Issue> {
  const issue = await readFields(session, key);
  const fields = issue.fields;
  const workflow = session.workflowOf(key);
  const status = fields.status ?? { id: '', name: 'Unknown' };
  const comments = await readComments(session, key);
  return {
    key: issue.key,
    url: `${session.siteUrl}/browse/${issue.key}`,
    title: fields.summary ?? issue.key,
    text: adfToMarkdown(fields.description),
    type: fields.issuetype?.name ?? 'Task',
    kind: kindOfType(session, fields.issuetype?.name),
    status: status.name,
    isFinal: workflow.final.some((reference) => findStatus([status], reference) !== undefined),
    priority: await session.priorityOf(fields.priority),
    ...(fields.reporter == null ? {} : { reporter: trackerUser(fields.reporter) }),
    ...(fields.assignee == null ? {} : { assignee: trackerUser(fields.assignee) }),
    labels: fields.labels ?? [],
    comments: comments.map(commentOf),
    links: [...linksOf(session, issue), ...(await remoteLinks(session, key))],
    // The history file belongs to the module. It is not an input of the story for the agents.
    attachments: (fields.attachment ?? []).filter((file) => file.filename !== HISTORY_FILE).map((file) => ({
      name: file.filename,
      ...(file.mimeType === undefined ? {} : { mimeType: file.mimeType }),
      ...(file.size === undefined ? {} : { sizeBytes: file.size }),
      read: () => session.client.download(`/rest/api/3/attachment/content/${encodeURIComponent(file.id)}`),
    })),
    updated: toUtcIso(fields.updated ?? session.ctx.clock.now().toISOString()),
  };
}
