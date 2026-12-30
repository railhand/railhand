import { z } from 'zod';
import { parseDocument, renderDocument } from './frontmatter.ts';
import type { KnowledgeMeta } from './types.ts';
import { cleanVersion } from './version.ts';

const IndexSchema = z.object({
  technology: z.string().min(1),
  versionModel: z.enum(['minor', 'major']),
  lines: z.array(z.coerce.string()).default([]),
  latest: z.coerce.string().optional(),
  checked: z.coerce.string().optional(),
});

/** The front matter of `<technology>/index.md` of the library. */
export type BpIndex = z.infer<typeof IndexSchema>;

/** Reads `index.md`. A file without the needed keys gives `undefined`. */
export function parseIndex(text: string): BpIndex | undefined {
  const doc = parseDocument(text);
  if (doc === undefined) return undefined;
  const parsed = IndexSchema.safeParse(doc.data);
  return parsed.success ? parsed.data : undefined;
}

function numbers(line: string): number[] {
  return line.split('.').map((part) => Number.parseInt(part, 10) || 0);
}

function compareLines(left: string, right: string): number {
  const a = numbers(left);
  const b = numbers(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** The newest line of the index (the highest number), or `undefined` when the index has no line (AC-509.7). */
export function newestLine(index: BpIndex): string | undefined {
  return [...index.lines].sort(compareLines).at(-1);
}

/**
 * The version line of a version (AC-509.2): `4.1` for `4.1.3` with `versionModel: minor`, `21` for `21.0.4` with `major`.
 * With `minor`, a version with only the major number (`4`, `4.x`) is the newest line of that major.
 * When the line is not in the index and an older line exists, `fallback` is the newest older line (AC-509.3).
 * A line that is not in the index and has no older line has no `fallback`: only `common.md` is used.
 */
export function versionLine(index: BpIndex, version: string): { line: string; fallback?: string } {
  const match = /^v?(\d+)(?:\.(\d+))?/.exec(version.trim());
  if (match?.[1] === undefined) return { line: version.trim() };
  if (index.versionModel === 'minor' && match[2] === undefined) {
    // Without this, `4` counts as `4.0`, and a repository without the line `4` gets the rules of the major before.
    const sameMajor = index.lines.filter((candidate) => numbers(candidate)[0] === Number(match[1])).sort(compareLines).at(-1);
    if (sameMajor !== undefined) return { line: sameMajor };
  }
  const line = index.versionModel === 'major' || match[2] === undefined ? match[1] : `${match[1]}.${match[2]}`;
  if (index.lines.includes(line)) return { line };
  const older = index.lines.filter((candidate) => compareLines(candidate, line) < 0).sort(compareLines).at(-1);
  return older === undefined ? { line } : { line, fallback: older };
}

/** The version line that the merge and `best-practices status` use for a version of `profile.md`. */
export interface LineChoice {
  /** The line of the version. For an unknown version the newest line that has a file, or `''` without one. */
  line: string;
  /** The line whose file is used with `common.md`. `undefined` when only `common.md` is used. */
  used: string | undefined;
  /** The cleaned version (AC-509.6). `undefined` when the text has no number, so the version is unknown (AC-509.7). */
  version: string | undefined;
  /** True when the line of a known version is not listed or has no file, so a message names it (AC-509.3). */
  missing: boolean;
}

/**
 * The one choice of the version line, so the merge and `status` never differ (AC-509.2, AC-509.3, AC-509.7).
 * `files` are the file names of the technology. A line that is listed in the index but has no file counts as missing,
 * so the newest older line that has a file is used.
 */
export function chooseLine(index: BpIndex, version: string, files: readonly string[]): LineChoice {
  const withFile = index.lines.filter((line) => files.includes(`${line}.md`));
  const cleaned = cleanVersion(version);
  if (cleaned === undefined) {
    const newest = newestLine({ ...index, lines: withFile });
    return { line: newest ?? '', used: newest, version: undefined, missing: false };
  }
  const { line } = versionLine(index, cleaned);
  const used = withFile.includes(line) ? line : withFile.filter((candidate) => compareLines(candidate, line) < 0).sort(compareLines).at(-1);
  return { line, used, version: cleaned, missing: used !== line };
}

/** A file of one technology that `best-practices update` wants to write: its name in the folder, such as `2.4.md`, and its text. */
export interface LibraryText {
  file: string;
  content: string;
}

/**
 * Why an update would leave a technology in a state in which the engine loses rules without a message (AC-509.1, AC-509.3).
 * `current` is the `index.md` of the library now, `existing` are its file names, and `written` are the files of the update.
 * A listed line without a file that the library has already is no reason, so an old gap does not stop each update.
 */
export function updateProblems(current: string | undefined, existing: readonly string[], written: readonly LibraryText[]): string[] {
  const text = written.find((entry) => entry.file === 'index.md')?.content;
  const next = parseIndex(text ?? current ?? '');
  // Without an index there is no list of lines to compare with.
  if (next === undefined) return text === undefined ? [] : ['index.md: the engine cannot read it. It needs technology, versionModel (minor or major) and lines'];
  const before = parseIndex(current ?? '')?.lines ?? [];
  const names = new Set([...existing, ...written.map((entry) => entry.file)]);
  const withoutFile = next.lines.filter((line) => !before.includes(line) && !names.has(`${line}.md`));
  // These line files must be in the list: each one that is written, and each one that was listed until now.
  const lineFiles = new Set([...written.map((entry) => entry.file), ...before.map((line) => `${line}.md`).filter((name) => names.has(name))]);
  const unlisted = [...lineFiles].filter((name) => name !== 'index.md' && name !== 'common.md' && !next.lines.includes(name.replace(/\.md$/, '')));
  return [
    ...withoutFile.map((line) => `index.md lists the new line ${line}, but ${line}.md is missing`),
    ...unlisted.map((name) => `${name} is not in lines of index.md, so the engine never reads it`),
  ];
}

/** The rule blocks (`### <ID> <title>` with their text) of a library file or a merged file, without front matter and change log. */
export function ruleBlocks(text: string | undefined): string {
  if (text === undefined) return '';
  const lines = (parseDocument(text)?.body ?? text).split('\n');
  const start = lines.findIndex((line) => /^###\s/.test(line));
  if (start === -1) return '';
  const rest = lines.slice(start);
  const end = rest.findIndex((line) => /^##\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
}

/**
 * Merges the library files of one technology into one knowledge file (AC-509.1):
 * the common rules first, then the rules of the version line. `meta` holds the front matter. No agent runs.
 */
export function mergeBestPractices(index: BpIndex, common: string | undefined, version: string | undefined, meta: KnowledgeMeta): string {
  const rules = [ruleBlocks(common), ruleBlocks(version)].filter((block) => block !== '').join('\n\n');
  const sources = (meta.libraryFiles ?? []).join(', ');
  const body = [
    `# Best practices: ${index.technology} ${meta.technologyVersion ?? ''}`.trim(),
    '',
    '## Rules',
    '',
    rules,
    '',
    '## Change log',
    '',
    `- ${meta.updated.slice(0, 10)}: merged from ${sources === '' ? 'no library file' : sources}`,
    '',
  ].join('\n');
  return renderDocument(meta, body);
}
