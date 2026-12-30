import { parse, stringify } from 'yaml';

/** A Markdown file split into its front matter and its body. */
export interface ParsedDoc {
  data: Record<string, unknown>;
  body: string;
  hasFrontMatter: boolean;
}

/** The YAML of a front matter is not valid. The message says why, in plain words. */
export class FrontMatterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FrontMatterError';
  }
}

const BOM = String.fromCharCode(0xfeff);

/** Turns CRLF and CR into LF and removes a byte order mark (AC-1110.3). */
export function toLf(text: string): string {
  const clean = text.startsWith(BOM) ? text.slice(1) : text;
  return clean.replace(/\r\n?/g, '\n');
}

/** Finds the front matter block of LF text. Returns the YAML text and the rest, or undefined. */
function splitFrontMatter(text: string): { yaml: string; body: string } | undefined {
  if (!/^---[ \t]*\n/.test(text)) return undefined;
  const rest = text.slice(text.indexOf('\n') + 1);
  const close = /^---[ \t]*$/m.exec(rest);
  if (close === null) return undefined;
  const after = rest.slice(close.index + close[0].length);
  return { yaml: rest.slice(0, close.index), body: after.startsWith('\n') ? after.slice(1) : after };
}

/** Reads a Markdown file with an optional YAML front matter. LF and CRLF both work. */
export function parseDocument(raw: string): ParsedDoc {
  const text = toLf(raw);
  const parts = splitFrontMatter(text);
  if (parts === undefined) return { data: {}, body: text, hasFrontMatter: false };
  let value: unknown;
  try {
    value = parse(parts.yaml);
  } catch (error) {
    const first = error instanceof Error ? (error.message.split('\n')[0] ?? 'unknown error') : 'unknown error';
    throw new FrontMatterError(`The front matter is not valid YAML: ${first}`);
  }
  if (value === null || value === undefined) return { data: {}, body: parts.body, hasFrontMatter: true };
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new FrontMatterError('The front matter must be a list of "name: value" lines');
  }
  return { data: value as Record<string, unknown>, body: parts.body, hasFrontMatter: true };
}

/** A text value of the front matter, or the fallback when the value is missing or not text. */
export function textOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/** Writes a scalar the way YAML needs it, with quotes only when they are needed. */
export function yamlScalar(value: string | number | boolean): string {
  return stringify(value, { lineWidth: 0 }).trim();
}

function renderValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => yamlScalar(item as string)).join(', ')}]`;
  if (value === undefined || value === null) return '';
  return yamlScalar(value as string);
}

/** Writes a front matter block with simple values, then the body. The result has LF only. */
export function renderDocument(data: Record<string, unknown>, body: string): string {
  const lines = Object.entries(data).map(([name, value]) => {
    const text = renderValue(value);
    return text === '' ? `${name}:` : `${name}: ${text}`;
  });
  return `---\n${lines.join('\n')}\n---\n${toLf(body)}`;
}

/**
 * The index range of the front matter lines (between the two `---` lines) of raw text.
 * A byte order mark before the first `---` is skipped here and stays in the file.
 */
function frontMatterRange(lines: string[]): { start: number; end: number } | undefined {
  const first = lines[0]?.startsWith(BOM) === true ? lines[0].slice(1) : lines[0];
  if (first?.trimEnd() !== '---') return undefined;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]?.trimEnd() === '---') return { start: 1, end: index };
  }
  return undefined;
}

function findKeyLine(lines: string[], range: { start: number; end: number }, name: string): number {
  const pattern = new RegExp(`^${name}[ \\t]*:`);
  for (let index = range.start; index < range.end; index += 1) {
    if (pattern.test(lines[index] ?? '')) return index;
  }
  return -1;
}

/** Advances past a single or double quoted scalar and returns the index of its closing quote. */
function skipQuoted(text: string, start: number, quote: '"' | "'"): number {
  for (let index = start + 1; index < text.length; index += 1) {
    if (quote === '"' && text[index] === '\\') index += 1;
    else if (quote === "'" && text[index] === "'" && text[index + 1] === "'") index += 1;
    else if (text[index] === quote) return index;
  }
  return text.length;
}

/** Finds a trailing YAML comment (spaces then `#...`) outside single and double quotes. */
function trailingComment(line: string): string {
  const clean = line.endsWith('\r') ? line.slice(0, -1) : line;
  const colon = clean.indexOf(':');
  if (colon < 0) return '';
  for (let index = colon + 1; index < clean.length; index += 1) {
    const char = clean[index];
    if (char === '"' || char === "'") {
      index = skipQuoted(clean, index, char);
    } else if (char === '#' && (clean[index - 1] === ' ' || clean[index - 1] === '\t')) {
      let start = index - 1;
      while (start > colon + 1 && (clean[start - 1] === ' ' || clean[start - 1] === '\t')) start -= 1;
      return clean.slice(start);
    }
  }
  return '';
}

/**
 * Sets one value in the front matter and keeps every other byte of the file.
 * It replaces the value of an existing line (a trailing comment stays) or adds a new first line.
 */
export function setFrontMatterValue(raw: string, name: string, value: string | number | boolean): string {
  const lines = raw.split('\n');
  const range = frontMatterRange(lines);
  if (range === undefined) return raw;
  const cr = lines[0]?.endsWith('\r') === true ? '\r' : '';
  const text = yamlScalar(value);
  const index = findKeyLine(lines, range, name);
  if (index < 0) {
    lines.splice(range.start, 0, `${name}: ${text}${cr}`);
  } else {
    lines[index] = `${name}: ${text}${trailingComment(lines[index] ?? '')}${cr}`;
  }
  return lines.join('\n');
}

/** Removes the line of one front matter property and keeps every other byte (AC-1107.1). */
export function removeFrontMatterKey(raw: string, name: string): string {
  const lines = raw.split('\n');
  const range = frontMatterRange(lines);
  if (range === undefined) return raw;
  const index = findKeyLine(lines, range, name);
  if (index < 0) return raw;
  lines.splice(index, 1);
  return lines.join('\n');
}
