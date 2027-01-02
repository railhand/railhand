import type { Finding, RequirementsReview, SpecFiles, StoryKind } from '@railhand/core-api';
import type { CoreConfig } from '../config/core-schema.ts';
import { repeated } from './repeated.ts';
import { simpleGate } from './result.ts';
import type { GateResult } from './types.ts';

/** The `gates.spec` settings. */
export type SpecSettings = CoreConfig['gates']['spec'];

interface Doc {
  label: string;
  text: string;
}

const NOT_APPLICABLE = /Not applicable:\s*\S/i;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const PLACEHOLDERS: { word: string; pattern: RegExp }[] = [
  { word: 'TBD', pattern: /\bTBD\b/ },
  { word: 'TODO', pattern: /\bTODO\b/ },
  { word: '???', pattern: /\?\?\?/ },
  { word: '<...>', pattern: /<\s*(?:\.{2,}|…)?\s*>/ },
];

/** Gate 0 passes only when every Definition of Ready check passed and no question is open (AC-402.1). */
export function checkGate0(review: Pick<RequirementsReview, 'dorChecks' | 'questions'>): GateResult {
  const failed = review.dorChecks.filter((check) => !check.passed);
  const reasons = [
    ...failed.map((check) => `${check.id}${check.note === '' ? '' : ` (${check.note})`}`),
    ...review.questions.map((question) => `open question ${question.id}`),
  ];
  if (reasons.length === 0) return simpleGate(0, 'PASSED', 'all Definition of Ready checks passed');
  return simpleGate(0, 'FAILED', `not ready: ${reasons.join(', ')}`);
}

function withoutFences(text: string): string {
  const out: string[] = [];
  let inside = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inside = !inside;
      out.push('');
    } else out.push(inside ? '' : line);
  }
  return out.join('\n');
}

function headingName(text: string): string {
  return text
    .replaceAll('*', '')
    .replace(/^\d+(?:\.\d+)*\.?\s+/, '')
    .replace(/:\s*$/, '')
    .trim()
    .toLowerCase();
}

function sectionBody(lines: readonly string[], start: number, level: number): string {
  const body: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const heading = HEADING.exec(lines[index] ?? '');
    if (heading !== null && (heading[1] ?? '').length <= level) break;
    body.push(lines[index] ?? '');
  }
  return body.join('\n');
}

class FindingList {
  readonly items: Finding[] = [];

  add(ruleId: string, quote: string, text: string, fix: string): void {
    this.items.push({ id: `G1-${String(this.items.length + 1).padStart(3, '0')}`, severity: 'HIGH', ruleId, quote, text, fix });
  }
}

function sectionFindings(doc: Doc, names: readonly string[], out: FindingList): void {
  const lines = withoutFences(doc.text).split('\n');
  for (const name of names) {
    const index = lines.findIndex((line) => {
      const heading = HEADING.exec(line);
      return heading !== null && headingName(heading[2] ?? '') === name.toLowerCase();
    });
    const heading = HEADING.exec(lines[index] ?? '');
    const body = heading === null ? '' : sectionBody(lines, index, (heading[1] ?? '').length);
    if (heading === null) {
      out.add('spec/missing-section', name, `${doc.label} has no section "${name}"`, `Add the section "${name}" or write "Not applicable: <reason>" in it.`);
    } else if (body.trim() === '' && !NOT_APPLICABLE.test(lines[index] ?? '')) {
      out.add('spec/empty-section', name, `${doc.label} has an empty section "${name}"`, `Fill the section "${name}" or write "Not applicable: <reason>".`);
    }
  }
}

function splitSentences(line: string): string[] {
  return line.split(/(?<=[.!?])\s+(?=[A-Z0-9"'([`*-])/).filter((sentence) => sentence.trim() !== '');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** IDs such as `AC-001.1`, `REQ-001` or `DEC-002`. Their digits are not a number that makes a vague word concrete. */
const ID_TOKEN = /\b[A-Z]{1,5}-\d+(?:\.\d+)?\b/g;

function contentFindings(doc: Doc, vagueWords: readonly string[], out: FindingList): void {
  const vague = vagueWords.map((word) => ({ word, pattern: new RegExp(`(?<![\\w-])${escapeRegExp(word)}(?![\\w-])`, 'i') }));
  for (const rawLine of withoutFences(doc.text).split('\n')) {
    const line = rawLine.replace(/`[^`]*`/g, '');
    for (const sentence of splitSentences(line)) {
      const quote = sentence.trim();
      for (const entry of PLACEHOLDERS) {
        if (entry.pattern.test(sentence)) out.add('spec/placeholder', quote, `${doc.label} has the placeholder "${entry.word}"`, 'Replace the placeholder with a real text.');
      }
      if (/\d/.test(sentence.replace(ID_TOKEN, ''))) continue;
      for (const entry of vague) {
        if (entry.pattern.test(sentence)) out.add('spec/vague-word', quote, `${doc.label} uses the vague word "${entry.word}" without a number`, 'Give a number or a limit, for example "p95 under 200 ms".');
      }
    }
  }
}

/**
 * The number of a part names its sub-task, its plan and its link, so two parts with one number would overwrite each
 * other (AC-402.42). The quote has the titles, so that `fix-spec` finds the parts.
 */
function numberFindings(parts: SpecFiles['parts'], out: FindingList): void {
  for (const number of repeated(parts.map((part) => part.number))) {
    const titles = parts.filter((part) => part.number === number).map((part) => part.title);
    const fix = 'Give each part its own number: keep one part and give each other part a free number. Then check every dependsOn that names this number.';
    out.add('spec/duplicate-part', titles.join(', '), `More than one part has the number ${String(number)}`, fix);
  }
}

const LINE_START = /^\s*(?:[-*+]\s+|\d+[.)]\s+|\|\s*|#{1,6}\s+|>\s*)*(?:\*\*|`)?(AC-\d{3,}\.\d+|TC-\d{3,})\b/;
const AC_ID = /AC-\d{3,}\.\d+/g;
const TEST_CASE_ROW = /^\s*(?:[-*+]\s+|\d+[.)]\s+|\|)/;

function idFindings(docs: readonly Doc[], decisions: string, out: FindingList): void {
  const defined = new Set<string>();
  const covered = new Set<string>();
  const cases: { id: string; covers: string[] }[] = [];
  const text = docs.map((doc) => withoutFences(doc.text)).join('\n');
  for (const line of text.split('\n')) {
    const start = LINE_START.exec(line)?.[1];
    if (start === undefined) continue;
    if (start.startsWith('AC-')) defined.add(start);
    else {
      // Only a table row or a list item is a test case with a Covers link. A heading such as "### TC-001"
      // or a prose line such as "TC-001 to TC-008 give full coverage" is not (AC-402.4).
      if (!TEST_CASE_ROW.test(line)) continue;
      const covers = [...line.matchAll(AC_ID)].map((match) => match[0]);
      covers.forEach((id) => covered.add(id));
      cases.push({ id: start, covers });
    }
  }
  for (const id of defined) {
    if (!covered.has(id)) out.add('spec/ac-without-tc', id, `The acceptance criterion ${id} has no test case`, `Add a test case that covers ${id}.`);
  }
  for (const entry of cases) {
    if (entry.covers.length === 0) out.add('spec/tc-without-ac', entry.id, `The test case ${entry.id} covers no acceptance criterion`, `Put the ID of an acceptance criterion in the Covers column of ${entry.id}. A table row or a list item that starts with ${entry.id} is a test case, so a list item needs a criterion ID too. Add the ID, or remove the list item and keep the table row.`);
  }
  for (const id of new Set(decisions.match(/DEC-\d{3,}/g) ?? [])) {
    if (!text.includes(id)) out.add('spec/dec-unreferenced', id, `The decision ${id} of decisions.md is not used in the spec`, `Reference ${id} where it applies, or remove it if it was replaced.`);
  }
}

/**
 * The script checks of Gate 1 (AC-402.2 to AC-402.4 and AC-402.42). Each part has its own number. Each part must have the
 * mandatory sections of the story kind (the root document when the spec has no parts). Content and ID checks run on the
 * whole spec. Every finding is `HIGH`.
 */
export function checkSpec(files: SpecFiles, kind: StoryKind, decisions: string, cfg: SpecSettings): Finding[] {
  const docs: Doc[] = [{ label: 'The root document', text: files.index }, ...files.parts.map((part) => ({ label: `Part ${String(part.number)}`, text: part.content }))];
  const sectionDocs = files.parts.length === 0 ? docs : docs.slice(1);
  const names = kind === 'feature' ? cfg.sections.feature : kind === 'bug' ? cfg.sections.bug : [];
  const out = new FindingList();
  numberFindings(files.parts, out);
  for (const doc of sectionDocs) sectionFindings(doc, names, out);
  for (const doc of docs) contentFindings(doc, cfg.vagueWords, out);
  idFindings(docs, decisions, out);
  return out.items;
}
