import { errorMessage } from '@railhand/core-api';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import type { SchemaOptions } from 'yaml';

/** A Markdown file split into its YAML front matter and the text after it. */
export interface FrontMatterFile {
  /** The parsed front matter. `undefined` when there is none. */
  data: unknown;
  /** The text after the front matter, or the whole text when there is no front matter. */
  body: string;
  /** Set when the front matter is not valid YAML. */
  error?: string;
}

const FRONT = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Splits a Markdown text. A text without a front matter block gives `data: undefined`. `options` changes how the YAML is read. */
export function splitFrontMatter(text: string, options: SchemaOptions = {}): FrontMatterFile {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const match = FRONT.exec(clean);
  if (match?.[1] === undefined) return { data: undefined, body: clean };
  const body = clean.slice(match[0].length);
  try {
    return { data: parse(match[1], options) as unknown, body };
  } catch (error) {
    return { data: undefined, body, error: `the front matter is not valid YAML: ${errorMessage(error)}` };
  }
}

/** SHA-256 of a text as 64 lower case hex characters. */
export function sha256Text(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
