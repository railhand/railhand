import type { SpecComment } from '@railhand/core-api';
import type { JiraSession } from '../jira/session.ts';
import { toUtcIso } from '../jira/types.ts';
import { storageToText } from './storage-read.ts';

interface RawComment {
  id: string;
  history?: { createdBy?: { displayName?: string; publicName?: string }; createdDate?: string };
  body?: { storage?: { value?: string } };
  extensions?: { resolution?: { status?: string }; inlineProperties?: { originalSelection?: string } };
}

interface RawList {
  results: RawComment[];
  _links?: { next?: string };
}

function textOf(raw: RawComment): string {
  const text = storageToText(raw.body?.storage?.value ?? '');
  const selection = raw.extensions?.inlineProperties?.originalSelection;
  return selection === undefined ? text : `On the text "${selection}":\n${text}`;
}

function toComment(raw: RawComment, file: string | undefined): SpecComment {
  const created = raw.history?.createdDate;
  const author = raw.history?.createdBy?.displayName ?? raw.history?.createdBy?.publicName;
  const comment: SpecComment = { id: raw.id, text: textOf(raw) };
  if (file !== undefined) comment.file = file;
  if (author !== undefined) comment.author = author;
  if (created !== undefined) comment.created = toUtcIso(created);
  return comment;
}

/**
 * The open footer and inline comments of one page (AC-1808.3), as `SpecComment`. Resolved comments are left out.
 * `file` is the spec file of the page, or `undefined` for the root page.
 */
export async function readPageComments(session: JiraSession, pageId: string, file: string | undefined): Promise<SpecComment[]> {
  const comments: SpecComment[] = [];
  for (let start = 0; ; ) {
    const list = await session.client.json<RawList>('confluence', 'GET', `/rest/api/content/${encodeURIComponent(pageId)}/child/comment?location=footer&location=inline`, {
      query: { expand: 'body.storage,history,extensions.inlineProperties,extensions.resolution', depth: 'all', start, limit: 100 },
    });
    comments.push(...list.results.filter((raw) => raw.extensions?.resolution?.status !== 'resolved').map((raw) => toComment(raw, file)));
    start += list.results.length;
    if (list._links?.next === undefined || list.results.length === 0) return comments;
  }
}
