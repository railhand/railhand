import { join, posix } from 'node:path';
import { checkDiagrams } from './docs-diagrams.ts';
import { checkFromBlocks } from './docs-from.ts';
import { checkProse } from './docs-prose.ts';
import type { PageRule } from './docs-rules.ts';
import { exists } from './files.ts';
import type { MdDoc } from './markdown-scan.ts';
import { scanMarkdown } from './markdown-scan.ts';

const MAX_PAGE_LINES = 400;

/** Checks that each required `##` heading is there and that the required headings keep their order. */
export function checkHeadings(path: string, label: string, doc: MdDoc, required: readonly string[]): string[] {
  const lines = new Map<string, number>();
  for (const heading of doc.headings) {
    if (heading.level === 2 && !lines.has(heading.text)) lines.set(heading.text, heading.line);
  }
  const findings: string[] = [];
  required.forEach((title, position) => {
    const line = lines.get(title);
    if (line === undefined) {
      findings.push(`${path} (${label}): misses the heading "${title}"`);
      return;
    }
    const earlier = required.slice(0, position);
    if (earlier.some((other) => (lines.get(other) ?? -1) > line)) {
      findings.push(`${path} (${label}): has the heading "${title}" out of order`);
    }
  });
  return findings;
}

/** Checks that every relative link of the file points to an existing file or folder. */
export async function checkLinks(root: string, path: string, doc: MdDoc): Promise<string[]> {
  const findings: string[] = [];
  for (const link of doc.links) {
    const target = posix.join(posix.dirname(path), decodeURI(link.target));
    if (!(await exists(join(root, target)))) findings.push(`${path}:${String(link.line)}: broken link "${link.target}"`);
  }
  return findings;
}

/** What the page checks need to know about one page. */
export interface PageInput {
  readonly root: string;
  /** The path of the page from the repository root, with `/` separators. */
  readonly path: string;
  /** The package name for the findings. */
  readonly label: string;
  readonly text: string;
  /** The rule of this page when its task is done. Without it only the rules for every page apply. */
  readonly rule: PageRule | undefined;
}

/**
 * Checks one page of `docs/`: its size, its `##` headings and `Next steps`, its diagrams, its links and its prose.
 */
export async function checkPage(input: PageInput): Promise<string[]> {
  const { root, path, label, text, rule } = input;
  const doc = scanMarkdown(text);
  const findings: string[] = [];
  if (doc.lineCount > MAX_PAGE_LINES) {
    findings.push(`${path}: page has ${String(doc.lineCount)} lines (limit ${String(MAX_PAGE_LINES)})`);
  }
  const isIndex = posix.basename(path) === 'README.md';
  findings.push(...checkHeadings(path, label, doc, [...(rule?.headings ?? []), ...(isIndex ? [] : ['Next steps'])]));
  const diagrams = checkDiagrams(path, doc);
  findings.push(...diagrams.findings);
  if (rule !== undefined && diagrams.count < rule.diagrams) {
    findings.push(`${path} (${label}): has ${String(diagrams.count)} diagrams, needs at least ${String(rule.diagrams)}`);
  }
  findings.push(...(await checkLinks(root, path, doc)), ...(await checkFromBlocks(root, path, doc)), ...checkProse(path, label, doc));
  return findings;
}
