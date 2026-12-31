import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runCheckCli } from './lib/cli.ts';
import { listRepoFiles } from './lib/files.ts';
import { planRows, readMarkdown } from './lib/tc-spec.ts';
import type { Check } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

const SPEC = 'docs/spec';
/** The reports of the first review number their findings in their own way. */
const NOT_READ = 'docs/validation/';

const REFERENCE = /(?<![\w-])(AC-N?\d+(?:\.\d+)?|(?:FR|TC|NFR|OD|D|T|A)-\d+)(?!\w)/g;
/** The sentence of the spec index that names the numbers without a row. It is no reference to them. */
const UNUSED_NUMBERS = /The numbers [^.]* are not used\./g;

/** How each note defines its IDs. The decision tables are in the index only, other notes repeat such rows. */
const IN_EVERY_NOTE = [/^#{2,6}\s+(FR-\d+)\b/, /^\s*-\s+(AC-N?\d+\.\d+)\b/, /^-\s+\*\*(NFR-\d+)\b/, /^\|\s*(TC-\d+)\s*\|/];
const IN_THE_INDEX = [/^\|\s*((?:D|OD|A)-\d+)\s*\|/];

/** Every ID that the spec defines. Tasks come from the task table of the plan only. */
function definedIds(notes: ReadonlyMap<string, string>): Set<string> {
  const defined = new Set(planRows(notes.get('plan.md') ?? '').map((row) => row.id));
  for (const [file, text] of notes) {
    const patterns = file === 'README.md' ? [...IN_EVERY_NOTE, ...IN_THE_INDEX] : IN_EVERY_NOTE;
    for (const line of text.split('\n')) {
      for (const pattern of patterns) {
        const id = pattern.exec(line)?.[1];
        if (id === undefined) continue;
        defined.add(id);
        // `AC-101` without a number names all criteria of one requirement.
        if (id.startsWith('AC-')) defined.add(id.slice(0, id.indexOf('.')));
      }
    }
  }
  return defined;
}

/**
 * The IDs that the text after `id` names without their kind: `AC-101.1 to .3`, `AC-101.1, 102.1` and `TC-101 to 104`.
 * A bare number counts only after `to` and with as many digits as the first one, so a plain number in prose is not an ID.
 */
function shortForms(id: string, rest: string): string[] {
  if (id.startsWith('AC-')) {
    if (!id.includes('.')) return [];
    const requirement = id.slice(0, id.indexOf('.'));
    const tail = /^(?:(?:\s*,\s*|\s+(?:to|and|or)\s+)(?:\.\d+|\d{3,4}\.\d+)(?!\w))+/.exec(rest)?.[0] ?? '';
    return (tail.match(/(?:\d{3,4})?\.\d+/g) ?? []).map((part) => (part.startsWith('.') ? `${requirement}${part}` : `AC-${part}`));
  }
  const [kind = '', number = ''] = id.split('-');
  const last = new RegExp(`^\\s+to\\s+(\\d{${String(number.length)}})(?!\\w|\\.\\d)`).exec(rest)?.[1];
  return last === undefined ? [] : [`${kind}-${last}`];
}

/** The IDs that one line names. A range gives its two ends, because numbers between them may be unused. */
function referencesOf(line: string): Set<string> {
  const ids = new Set<string>();
  for (const match of line.matchAll(REFERENCE)) {
    const id = match[1] ?? '';
    for (const found of [id, ...shortForms(id, line.slice(match.index + match[0].length))]) ids.add(found);
  }
  return ids;
}

/** True for the ID of a story, such as the `TC-001` of D-33. The numbers of the spec start at 101. */
function isStoryExample(id: string): boolean {
  const number = /^(?:FR|AC|TC)-(\d+)/.exec(id)?.[1];
  return number !== undefined && Number(number) < 100;
}

async function findingsOf(root: string, file: string, defined: ReadonlySet<string>): Promise<string[]> {
  let text = await readFile(join(root, file), 'utf8');
  if (text.includes('\0')) return [];
  if (file === `${SPEC}/README.md`) text = text.replace(UNUSED_NUMBERS, '');
  return text.split('\n').flatMap((line, index) =>
    [...referencesOf(line)]
      .filter((id) => !defined.has(id) && !isStoryExample(id))
      .map((id) => `${file}:${String(index + 1)}: ${id} is not defined in the spec`),
  );
}

/**
 * Fails when a file of the repository names a requirement, criterion, test case, decision, task or assumption that
 * `docs/spec/` does not define (AC-2311.1 to AC-2311.4), so that a broken reference cannot come back.
 */
export const checkSpecRefs: Check = async (root) => {
  const defined = definedIds(await readMarkdown(join(root, SPEC)));
  const findings: string[] = [];
  for (const file of await listRepoFiles(root)) {
    if (!file.startsWith(NOT_READ)) findings.push(...(await findingsOf(root, file, defined)));
  }
  return { name: 'check-spec-refs', findings };
};

if (import.meta.main) {
  process.exitCode = await runCheckCli(checkSpecRefs, process.argv.slice(2), process.env, consoleLog);
}
