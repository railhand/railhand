import type { SpecComment } from '@railhand/core-api';
import { renderDocument } from './front-matter.ts';
import { sha256 } from './files.ts';

/** The text of a new `spec-review.md` with `decision: pending` (AC-1104.1). */
export function renderReviewFile(key: string, created: string): string {
  const body = [
    `# ${key}: spec review`,
    '',
    '## How to review',
    '',
    'Read `spec/index.md` and the part files in `spec/`. Then do these steps.',
    '',
    '1. Write one comment on each line below the heading "Comments".',
    '2. To comment on one spec file, start the line with its name, for example `01-api.md: rename the field`.',
    '3. A line without a file name is a comment on the whole spec.',
    '4. Set `decision` at the top of this file to `approved` or `changes-requested`.',
    '',
    '## Comments',
    '',
  ].join('\n');
  return renderDocument({ key, decision: 'pending', created }, body);
}

const FILE_COMMENT = /^(\d{2,}-[A-Za-z0-9._-]+\.md):\s*(.*)$/;

/** Reads the comments under the heading "Comments" (AC-1104.2). */
export function parseComments(body: string): SpecComment[] {
  const comments: SpecComment[] = [];
  let inComments = false;
  for (const raw of body.split('\n')) {
    if (/^##\s+Comments\s*$/i.test(raw)) {
      inComments = true;
      continue;
    }
    if (!inComments) continue;
    if (/^#{1,6}\s/.test(raw)) break;
    const line = raw.replace(/^\s*(?:[-*]\s+)?/, '').trim();
    if (line === '') continue;
    const match = FILE_COMMENT.exec(line);
    const text = match?.[2] ?? line;
    const comment: SpecComment = { id: sha256(`${match?.[1] ?? ''}:${text}`).slice(0, 12), text };
    if (match?.[1] !== undefined) comment.file = match[1];
    comments.push(comment);
  }
  return comments;
}
