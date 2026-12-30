import { stringify } from 'yaml';
import type { SchemaOptions } from 'yaml';
import { splitFrontMatter } from '../prompts/front-matter.ts';
import type { KnowledgeMeta } from './types.ts';

/** A Markdown file with YAML front matter. */
export interface Document {
  data: Record<string, unknown>;
  body: string;
}

const META_KEYS = ['type', 'kind', 'repository', 'created', 'updated', 'validated', 'sourceCommit', 'inputsHash', 'technology', 'technologyVersion', 'provider', 'libraryFiles'];

/** Reads YAML without numbers with a dot, so a version such as `3.10` stays the text "3.10" and does not become 3.1. */
const DOT_NUMBERS_AS_TEXT: SchemaOptions = { customTags: (tags) => tags.filter((tag) => typeof tag === 'string' || tag.tag !== 'tag:yaml.org,2002:float') };

/**
 * Splits a file into front matter and body. Returns `undefined` when the file has no valid front matter.
 * A number with a dot is read as text (see `DOT_NUMBERS_AS_TEXT`). The `timeouts` are minutes, so they stay numbers.
 */
export function parseDocument(text: string): Document | undefined {
  const normal = text.replaceAll('\r\n', '\n');
  const { data, body, error } = splitFrontMatter(normal, DOT_NUMBERS_AS_TEXT);
  if (error !== undefined || typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
  const record = data as Record<string, unknown>;
  if ('timeouts' in record) record.timeouts = (splitFrontMatter(normal).data as Record<string, unknown>).timeouts;
  return { data: record, body };
}

/** Writes front matter and body as one text. */
export function renderDocument(data: object, body: string): string {
  const head = stringify(data, { lineWidth: 0 });
  return `---\n${head}---\n${body.endsWith('\n') ? body : `${body}\n`}`;
}

/**
 * Puts the keys that the orchestrator owns (AC-505.1) at the top of the front matter of `content`
 * and keeps all other keys of the agent. A text without front matter gets new front matter.
 */
export function withMeta(content: string, meta: KnowledgeMeta): string {
  const doc = parseDocument(content) ?? { data: {}, body: content };
  const own = Object.fromEntries(META_KEYS.flatMap((key) => (key in meta ? [[key, (meta as unknown as Record<string, unknown>)[key]]] : [])));
  const rest = Object.fromEntries(Object.entries(doc.data).filter(([key]) => !META_KEYS.includes(key)));
  return renderDocument({ ...own, ...rest }, doc.body.replace(/^\n+/, ''));
}

/** Reads the owned keys of a document, or `undefined` when a required one is missing or not a text. */
export function metaOf(data: Record<string, unknown>): KnowledgeMeta | undefined {
  for (const key of ['type', 'kind', 'repository', 'created', 'updated', 'validated', 'sourceCommit', 'inputsHash']) {
    if (typeof data[key] !== 'string') return undefined;
  }
  return data as unknown as KnowledgeMeta;
}

function headingIndex(lines: string[], title: string): number {
  return lines.findIndex((line) => line.trim().toLowerCase() === `## ${title}`.toLowerCase());
}

function sectionEnd(lines: string[], start: number): number {
  const next = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return next === -1 ? lines.length : next;
}

/** Adds `- <line>` at the end of the section `## Change log`. A body without the section is not changed. */
export function appendChangeLog(body: string, line: string): string {
  const lines = body.split('\n');
  const start = headingIndex(lines, 'Change log');
  if (start === -1) return body;
  let end = sectionEnd(lines, start);
  while (end > start + 1 && (lines[end - 1] ?? '').trim() === '') end -= 1;
  lines.splice(end, 0, `- ${line}`);
  return lines.join('\n');
}

/**
 * Removes the oldest entries of `## Change log` when it has more than `keep` entries. An entry starts with `- ` or `* `
 * at the start of a line, and the lines up to the next entry belong to it.
 */
export function keepLastChangeLogEntries(body: string, keep: number): string {
  const lines = body.split('\n');
  const start = headingIndex(lines, 'Change log');
  if (start === -1) return body;
  const end = sectionEnd(lines, start);
  const entries = lines.flatMap((line, index) => (index > start && index < end && /^[-*] /.test(line) ? [index] : []));
  const [oldest] = entries;
  const firstKept = entries.at(-keep);
  if (oldest === undefined || firstKept === undefined) return body;
  lines.splice(oldest, firstKept - oldest);
  return lines.join('\n');
}

/** Replaces the text of the section `## <title>`. A missing section is added before `## Change log`, or at the end. */
export function setSection(body: string, title: string, text: string): string {
  const lines = body.split('\n');
  const block = [`## ${title}`, '', ...text.split('\n'), ''];
  const start = headingIndex(lines, title);
  if (start !== -1) {
    lines.splice(start, sectionEnd(lines, start) - start, ...block);
    return lines.join('\n');
  }
  const log = headingIndex(lines, 'Change log');
  if (log !== -1) {
    lines.splice(log, 0, ...block);
    return lines.join('\n');
  }
  return `${body.replace(/\n*$/, '\n\n')}${block.join('\n')}`;
}
