import type { AttentionItem, FileProblem } from './attention-store.ts';

/** One row of BOARD.md. */
export interface BoardRow {
  key: string;
  title: string;
  state: string;
  next: string;
  prs: string[];
}

/** One item of ATTENTION.md with its heading. */
export interface ShownItem {
  item: AttentionItem;
  heading: string;
}

function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
}

/** The text of BOARD.md: one row for each story (AC-1108.1). */
export function renderBoard(rows: BoardRow[]): string {
  const lines = [
    '# Board',
    '',
    'This file is written by railhand. Do not edit it.',
    '',
    '| Story | Title | State | Who acts next | Pull requests |',
    '|---|---|---|---|---|',
    ...rows.map((row) => {
      const prs = row.prs.map((url, index) => `[PR ${String(index + 1)}](${url})`).join(', ');
      return `| [${row.key}](stories/${row.key}/story.md) | ${cell(row.title)} | ${row.state} | ${cell(row.next)} | ${prs} |`;
    }),
    '',
  ];
  return lines.join('\n');
}

function isUrl(text: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
}

/** Shows a path or URL as a Markdown link. An absolute path inside the folder becomes a relative link. */
function openLink(where: string, root: string): string {
  if (isUrl(where)) return `<${where}>`;
  const unix = where.split('\\').join('/');
  const base = root.split('\\').join('/');
  const rel = unix.startsWith(`${base}/`) ? unix.slice(base.length + 1) : unix;
  return `[${rel}](${rel.split(' ').join('%20')})`;
}

/** The text of ATTENTION.md: each waiting item with the file to open and what to do (AC-1108.1). */
export function renderAttention(items: ShownItem[], problems: FileProblem[], root: string): string {
  const lines = ['# Waiting for you', '', 'This file is written by railhand. Do not edit it.', ''];
  if (items.length === 0 && problems.length === 0) lines.push('Nothing waits for you now.', '');
  for (const { item, heading } of items) {
    lines.push(`## ${heading}`, '', `- Open: ${openLink(item.where, root)}`, `- Do: ${item.action}`, `- Kind: ${item.kind}`);
    if (item.report !== undefined && item.report !== '') lines.push('', item.report);
    lines.push('');
  }
  if (problems.length > 0) {
    lines.push('## Files that railhand cannot read', '');
    for (const problem of problems) lines.push(`- Open: ${openLink(problem.path, root)}`, `  - Problem: ${problem.reason}`, '  - Do: fix the file, railhand reads it again at the next poll.');
    lines.push('');
  }
  return lines.join('\n');
}
