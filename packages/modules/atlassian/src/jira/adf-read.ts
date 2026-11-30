import type { AdfNode } from './adf-types.ts';

function applyMarks(value: string, node: AdfNode): string {
  let result = value;
  for (const mark of node.marks ?? []) {
    if (mark.type === 'code') result = `\`${result}\``;
    else if (mark.type === 'strong') result = `**${result}**`;
    else if (mark.type === 'em') result = `*${result}*`;
    else if (mark.type === 'strike') result = `~~${result}~~`;
    else if (mark.type === 'link' && typeof mark.attrs?.href === 'string') result = `[${result}](${mark.attrs.href})`;
  }
  return result;
}

function inline(node: AdfNode): string {
  switch (node.type) {
    case 'text':
      return applyMarks(node.text ?? '', node);
    case 'hardBreak':
      return '\n';
    case 'mention':
      return typeof node.attrs?.text === 'string' ? node.attrs.text : '@user';
    case 'inlineCard':
      return typeof node.attrs?.url === 'string' ? node.attrs.url : '';
    case 'emoji':
      return typeof node.attrs?.text === 'string' ? node.attrs.text : '';
    default:
      return (node.content ?? []).map(inline).join('');
  }
}

function listLines(node: AdfNode, indent: string): string[] {
  const first = typeof node.attrs?.order === 'number' ? node.attrs.order : 1;
  return (node.content ?? []).flatMap((item, index) => {
    const bullet = node.type === 'orderedList' ? `${String(first + index)}.` : '-';
    const parts = (item.content ?? []).map((child) => block(child, `${indent}  `).trimEnd());
    const [head = '', ...rest] = parts;
    return [`${indent}${bullet} ${head.trimStart()}`, ...rest.filter((part) => part !== '')];
  });
}

function tableLines(node: AdfNode): string[] {
  const rows = (node.content ?? []).map((row) => (row.content ?? []).map((cell) => (cell.content ?? []).map((child) => block(child, '').trim()).join(' ').replace(/\|/g, '\\|')));
  const [head, ...body] = rows;
  if (head === undefined) return [];
  const line = (cells: string[]): string => `| ${cells.join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...body.map(line)];
}

function numberAttr(node: AdfNode, name: string, fallback: number): number {
  const value = node.attrs?.[name];
  return typeof value === 'number' ? value : fallback;
}

function stringAttr(node: AdfNode, name: string): string {
  const value = node.attrs?.[name];
  return typeof value === 'string' ? value : '';
}

const INLINE_TYPES = new Set(['text', 'mention', 'inlineCard']);

function block(node: AdfNode, indent: string): string {
  const children = node.content ?? [];
  switch (node.type) {
    case 'paragraph':
      return children.map(inline).join('');
    case 'heading':
      return `${'#'.repeat(numberAttr(node, 'level', 1))} ${children.map(inline).join('')}`;
    case 'bulletList':
    case 'orderedList':
      return listLines(node, indent).join('\n');
    case 'codeBlock':
      return `\`\`\`${stringAttr(node, 'language')}\n${children.map(inline).join('')}\n\`\`\``;
    case 'blockquote':
      return children.map((child) => block(child, indent)).join('\n\n').split('\n').map((line) => `> ${line}`).join('\n');
    case 'rule':
      return '---';
    case 'table':
      return tableLines(node).join('\n');
    default:
      if (INLINE_TYPES.has(node.type)) return inline(node);
      return children.map((child) => block(child, indent)).filter((part) => part !== '').join('\n\n');
  }
}

/** Converts an ADF document to Markdown. Unknown nodes give the text of their children. */
export function adfToMarkdown(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || value === null) return '';
  return block(value as AdfNode, '').trim();
}
