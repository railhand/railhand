import { marked, type Token, type Tokens } from 'marked';
import { doc, paragraph, text, type AdfDoc, type AdfMark, type AdfNode } from './adf-types.ts';
import { unescapeMarkdown } from '../text-escape.ts';
import { isSafeAbsoluteHref } from './safe-href.ts';

function leaf(value: string, marks: AdfMark[]): AdfNode[] {
  return value === '' ? [] : [text(value, marks)];
}

/**
 * Adds a mark, unless the text already has one of this type, for example from `**a __b__ c**`. Jira refuses a text with two
 * marks of one type. The outer mark stays, so a linked image keeps the link around it.
 */
function withMark(marks: AdfMark[], mark: AdfMark): AdfMark[] {
  return marks.some((own) => own.type === mark.type) ? marks : [...marks, mark];
}

/** Joins text nodes that follow each other and have the same marks. */
function mergeText(nodes: AdfNode[]): AdfNode[] {
  const merged: AdfNode[] = [];
  for (const node of nodes) {
    const last = merged[merged.length - 1];
    if (last?.type === 'text' && node.type === 'text' && JSON.stringify(last.marks) === JSON.stringify(node.marks)) last.text = `${last.text ?? ''}${node.text ?? ''}`;
    else merged.push(node);
  }
  return merged;
}

/** Converts inline tokens to ADF nodes. `marks` are the marks of the parent (bold, italic, link). */
export function inlineNodes(tokens: Token[] | undefined, marks: AdfMark[] = []): AdfNode[] {
  return mergeText(rawInlineNodes(tokens, marks));
}

/** A link keeps its mark only for a safe target. Any other target gives the plain text of the link (AC-1806.3). */
function linkNodes(link: Tokens.Link, marks: AdfMark[]): AdfNode[] {
  const linked = isSafeAbsoluteHref(link.href) ? withMark(marks, { type: 'link', attrs: { href: link.href } }) : marks;
  return inlineNodes(link.tokens, linked);
}

/** An image is a link to its address with the alt text. An unsafe or relative address gives the alt text only. */
function imageNodes(image: Tokens.Image, marks: AdfMark[]): AdfNode[] {
  const label = image.text === '' ? image.href : image.text;
  return leaf(label, isSafeAbsoluteHref(image.href) ? withMark(marks, { type: 'link', attrs: { href: image.href } }) : marks);
}

function rawInlineNodes(tokens: Token[] | undefined, marks: AdfMark[]): AdfNode[] {
  const nodes: AdfNode[] = [];
  for (const token of tokens ?? []) {
    switch (token.type) {
      case 'strong':
        nodes.push(...inlineNodes((token as Tokens.Strong).tokens, withMark(marks, { type: 'strong' })));
        break;
      case 'em':
        nodes.push(...inlineNodes((token as Tokens.Em).tokens, withMark(marks, { type: 'em' })));
        break;
      case 'del':
        nodes.push(...inlineNodes((token as Tokens.Del).tokens, withMark(marks, { type: 'strike' })));
        break;
      case 'link':
        nodes.push(...linkNodes(token as Tokens.Link, marks));
        break;
      case 'codespan':
        // Code is shown as written, so an entity such as `&lt;` is not decoded.
        nodes.push(...leaf((token as Tokens.Codespan).text, [...marks.filter((mark) => mark.type === 'link'), { type: 'code' }]));
        break;
      case 'br':
        nodes.push({ type: 'hardBreak' });
        break;
      case 'checkbox':
        // The box of a task item in a list with empty lines. `listItem` writes it, so it would show twice.
        break;
      case 'image':
        nodes.push(...imageNodes(token as Tokens.Image, marks));
        break;
      case 'text': {
        const inner = (token as Tokens.Text).tokens;
        nodes.push(...(inner === undefined ? leaf(unescapeMarkdown((token as Tokens.Text).text), marks) : inlineNodes(inner, marks)));
        break;
      }
      case 'escape':
        nodes.push(...leaf(unescapeMarkdown((token as Tokens.Escape).text), marks));
        break;
      default:
        nodes.push(...leaf(token.raw, marks));
    }
  }
  return nodes;
}

/** The block types that ADF allows inside a list item and inside a block quote. */
const NESTED_BLOCKS = new Set(['paragraph', 'bulletList', 'orderedList', 'codeBlock']);

function plainText(node: AdfNode): string {
  return node.text ?? (node.content ?? []).map(plainText).join(node.type === 'tableRow' ? ' | ' : '');
}

/**
 * Jira answers 400 for a heading, a table, a rule or a block quote inside a list item or a block quote.
 * These blocks become paragraphs with their text, and a nested block quote gives its own blocks.
 */
function nestedBlocks(nodes: AdfNode[]): AdfNode[] {
  return nodes.flatMap((node): AdfNode[] => {
    if (NESTED_BLOCKS.has(node.type)) return [node];
    if (node.type === 'blockquote') return nestedBlocks(node.content ?? []);
    if (node.type === 'heading') return [paragraph(node.content ?? [])];
    if (node.type === 'table') return (node.content ?? []).map((row) => paragraph(leaf(plainText(row), [])));
    return [];
  });
}

function listItem(item: Tokens.ListItem): AdfNode {
  const content = nestedBlocks(blockNodes(item.tokens));
  // ADF does not allow a list item that starts with a list, for example from `- - item`.
  if (content[0]?.type === 'bulletList' || content[0]?.type === 'orderedList') content.unshift(paragraph([]));
  if (item.task) {
    const prefix = text(item.checked === true ? '[x] ' : '[ ] ');
    const first = content[0];
    if (first?.type === 'paragraph') first.content = [prefix, ...(first.content ?? [])];
    else content.unshift(paragraph([prefix]));
  }
  return { type: 'listItem', content: content.length === 0 ? [paragraph([])] : content };
}

function listNode(list: Tokens.List): AdfNode {
  const content = list.items.map(listItem);
  if (!list.ordered) return { type: 'bulletList', content };
  return { type: 'orderedList', attrs: { order: typeof list.start === 'number' ? list.start : 1 }, content };
}

function tableNode(table: Tokens.Table): AdfNode {
  const cell = (type: string, value: Tokens.TableCell): AdfNode => ({ type, content: [paragraph(inlineNodes(value.tokens))] });
  const rows: AdfNode[] = [{ type: 'tableRow', content: table.header.map((value) => cell('tableHeader', value)) }];
  for (const row of table.rows) rows.push({ type: 'tableRow', content: row.map((value) => cell('tableCell', value)) });
  return { type: 'table', attrs: { isNumberColumnEnabled: false, layout: 'default' }, content: rows };
}

function codeBlock(token: Tokens.Code): AdfNode {
  const language = (token.lang ?? '').trim().split(/\s+/)[0] ?? '';
  const node: AdfNode = { type: 'codeBlock' };
  if (language !== '') node.attrs = { language };
  if (token.text !== '') node.content = [text(token.text)];
  return node;
}

function quoteNode(quote: Tokens.Blockquote): AdfNode {
  const content = nestedBlocks(blockNodes(quote.tokens));
  return { type: 'blockquote', content: content.length === 0 ? [paragraph([])] : content };
}

/** Converts block tokens to ADF nodes. A `mermaid` block stays a code block with the language `mermaid` (AC-1806.2). */
export function blockNodes(tokens: Token[]): AdfNode[] {
  const nodes: AdfNode[] = [];
  for (const token of tokens) {
    switch (token.type) {
      case 'heading': {
        const heading = token as Tokens.Heading;
        nodes.push({ type: 'heading', attrs: { level: Math.min(heading.depth, 6) }, content: inlineNodes(heading.tokens) });
        break;
      }
      case 'paragraph':
      case 'text':
        nodes.push(paragraph(inlineNodes((token as Tokens.Text).tokens ?? [token])));
        break;
      case 'list':
        nodes.push(listNode(token as Tokens.List));
        break;
      case 'table':
        nodes.push(tableNode(token as Tokens.Table));
        break;
      case 'code':
        nodes.push(codeBlock(token as Tokens.Code));
        break;
      case 'blockquote':
        nodes.push(quoteNode(token as Tokens.Blockquote));
        break;
      case 'hr':
        nodes.push({ type: 'rule' });
        break;
      case 'space':
      case 'checkbox':
        break;
      default:
        if (token.raw.trim() !== '') nodes.push(paragraph([text(token.raw.trim())]));
    }
  }
  return nodes;
}

/** The longest Markdown text that goes to Jira. Jira refuses a comment or a description over 32767 characters. */
export const MAX_MARKDOWN_CHARS = 30_000;
const CUT_NOTE = 'The text was cut here because it is too long for Jira.';

/** Cuts a text at `MAX_MARKDOWN_CHARS` and never inside a surrogate pair. */
function cutText(markdown: string): string {
  const end = MAX_MARKDOWN_CHARS - ((markdown.charCodeAt(MAX_MARKDOWN_CHARS - 1) & 0xfc00) === 0xd800 ? 1 : 0);
  return markdown.slice(0, end);
}

/**
 * Converts Markdown to an ADF document with the `marked` lexer (AC-1806.1). A text over `MAX_MARKDOWN_CHARS` is cut,
 * and a short note is the last paragraph, so a long report does not stop the action with a Jira error.
 */
export function markdownToAdf(markdown: string): AdfDoc {
  if (markdown.length <= MAX_MARKDOWN_CHARS) return doc(blockNodes(marked.lexer(markdown)));
  return doc([...blockNodes(marked.lexer(cutText(markdown))), paragraph([text(CUT_NOTE, [{ type: 'em' }])])]);
}
