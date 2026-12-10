import type { MdDoc } from './markdown-scan.ts';
import { sentencesOf } from './markdown-scan.ts';

const MAX_SENTENCE_WORDS = 30;
const MAX_AVERAGE_WORDS = 20;
const LONG_DASH = '\u2014';

interface Paragraph {
  readonly line: number;
  readonly text: string;
}

/** Joins the prose lines into paragraphs. A blank line and a new list item end a paragraph. */
function paragraphsOf(doc: MdDoc): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  let current: { line: number; parts: string[] } | undefined;
  const flush = (): void => {
    if (current !== undefined) paragraphs.push({ line: current.line, text: current.parts.join(' ') });
    current = undefined;
  };
  for (const line of doc.prose) {
    if (line.text === '') {
      flush();
      continue;
    }
    if (line.start) flush();
    current ??= { line: line.line, parts: [] };
    current.parts.push(line.text);
  }
  flush();
  return paragraphs;
}

function wordCount(sentence: string): number {
  return sentence.split(/\s+/).filter((word) => word !== '').length;
}

/**
 * Checks the prose of one page (AC-2307.2). Code, tables and headings are not prose.
 * A sentence has at most 30 words, a page has an average of at most 20 words, and prose has no long dash and no semicolon.
 */
export function checkProse(path: string, label: string, doc: MdDoc): string[] {
  const findings: string[] = [];
  for (const line of doc.prose) {
    if (line.text.includes(LONG_DASH)) findings.push(`${path}:${String(line.line)}: long dash in prose`);
    if (line.text.includes(';')) findings.push(`${path}:${String(line.line)}: semicolon in prose`);
  }
  let words = 0;
  let sentences = 0;
  for (const paragraph of paragraphsOf(doc)) {
    for (const sentence of sentencesOf(paragraph.text)) {
      const count = wordCount(sentence);
      words += count;
      sentences += 1;
      if (count > MAX_SENTENCE_WORDS) {
        findings.push(`${path}:${String(paragraph.line)}: sentence has ${String(count)} words (limit ${String(MAX_SENTENCE_WORDS)})`);
      }
    }
  }
  const average = sentences === 0 ? 0 : words / sentences;
  if (average > MAX_AVERAGE_WORDS) {
    findings.push(`${path} (${label}): average sentence length is ${average.toFixed(1)} words (limit ${String(MAX_AVERAGE_WORDS)})`);
  }
  return findings;
}
