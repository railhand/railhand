import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** One comma separated entry of a TC cell: its test case IDs and the tasks in a note, if it has one. */
export interface Segment {
  readonly ids: string[];
  readonly tasks: string[] | undefined;
}

/** One row of a Traceability table that names test cases. */
export interface TraceRow {
  readonly file: string;
  readonly segments: Segment[];
  readonly tasks: string[];
}

/** One row of the task table of the plan. */
export interface PlanRow {
  readonly id: string;
  /** Text of the columns Task, Covers and Done when. */
  readonly text: string;
}

const TC_ROW = /^\|\s*(TC-\d+)\s*\|/;

/** Reads all Markdown files of a folder, keyed by the path relative to the folder. */
export async function readMarkdown(dir: string, rel = ''): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of await readdir(join(dir, rel), { withFileTypes: true })) {
    const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      for (const [path, text] of await readMarkdown(dir, next)) files.set(path, text);
    } else if (entry.name.endsWith('.md')) {
      files.set(next, await readFile(join(dir, next), 'utf8'));
    }
  }
  return files;
}

/** Numeric value of an ID such as `TC-101`. */
export function idNumber(id: string): number {
  return Number(id.slice(3));
}

/** Test case IDs found in the first column of a table, with the file that holds them. */
export function definedCases(files: Map<string, string>): { defined: Map<string, string>; duplicates: string[] } {
  const defined = new Map<string, string>();
  const duplicates: string[] = [];
  for (const [file, text] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    for (const line of text.split('\n')) {
      const id = TC_ROW.exec(line)?.[1];
      if (id === undefined) continue;
      if (defined.has(id)) duplicates.push(id);
      else defined.set(id, file);
    }
  }
  return { defined, duplicates };
}

/** Finds `TC-n` and `TC-a to TC-b` in a text. A range holds the defined IDs between the two numbers. */
export function parseRefs(text: string, defined: ReadonlyMap<string, string>): string[] {
  const ids: string[] = [];
  for (const match of text.matchAll(/TC-(\d+)(?:\s+to\s+TC-(\d+))?/g)) {
    const first = Number(match[1]);
    const last = match[2] === undefined ? first : Number(match[2]);
    if (match[2] === undefined) ids.push(`TC-${match[1] ?? ''}`);
    else ids.push(...[...defined.keys()].filter((id) => idNumber(id) >= first && idNumber(id) <= last));
  }
  return ids;
}

/** Splits a text at commas that are outside parentheses. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if (char === '(') depth += 1;
    if (char === ')') depth = Math.max(0, depth - 1);
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
}

/** Parses the TC cell of a Traceability row. A note in parentheses counts only when it names tasks. */
export function parseCell(cell: string, defined: ReadonlyMap<string, string>): Segment[] {
  return splitTopLevel(cell).map((part) => {
    const open = part.indexOf('(');
    const head = open >= 0 ? part.slice(0, open) : part;
    const note = open >= 0 ? part.slice(open) : '';
    return { ids: parseRefs(head, defined), tasks: note.match(/T-\d+/g) ?? undefined };
  });
}

function cellsOf(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

/** Reads the rows of the `## n. Traceability` table of one note that has the columns TC and Task. */
export function traceRows(file: string, text: string, defined: ReadonlyMap<string, string>): TraceRow[] {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => /^## \d+\. Traceability/.test(line));
  if (start < 0) return [];
  const rows: TraceRow[] = [];
  let tcColumn = -1;
  let taskColumn = -1;
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6} /.test(line)) break;
    if (!line.startsWith('|')) continue;
    const cells = cellsOf(line);
    if (tcColumn < 0) {
      tcColumn = cells.indexOf('TC');
      taskColumn = cells.indexOf('Task');
      if (tcColumn < 0 || taskColumn < 0) return [];
      continue;
    }
    if (/^-+$/.test(cells[0] ?? '')) continue;
    const segments = parseCell(cells[tcColumn] ?? '', defined);
    if (segments.some((segment) => segment.ids.length > 0)) {
      rows.push({ file, segments, tasks: cells[taskColumn]?.match(/T-\d+/g) ?? [] });
    }
  }
  return rows;
}

/** Reads the task table of the plan (header with ID, Covers and Done when). */
export function planRows(text: string): PlanRow[] {
  const rows: PlanRow[] = [];
  let columns: { task: number; covers: number; done: number } | undefined;
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) {
      if (columns !== undefined && rows.length > 0) break;
      continue;
    }
    const cells = cellsOf(line);
    if (columns === undefined) {
      if (cells[0] === 'ID' && cells.includes('Covers') && cells.includes('Done when')) {
        columns = { task: cells.indexOf('Task'), covers: cells.indexOf('Covers'), done: cells.indexOf('Done when') };
      }
      continue;
    }
    const id = cells[0] ?? '';
    if (/^T-\d+$/.test(id)) {
      const joined = [columns.task, columns.covers, columns.done].map((i) => cells[i] ?? '').join(' ');
      rows.push({ id, text: joined });
    }
  }
  return rows;
}

/** Reads the `manual` and `ci-job` lists of the test strategy. */
export function specialLists(strategy: string, defined: ReadonlyMap<string, string>): { manual: string[]; ciJob: string[] } {
  const list = (name: string): string[] => {
    const match = new RegExp(`\\*\\*\`${name}\`:\\*\\*([^*\\n]*)`).exec(strategy);
    return match?.[1] === undefined ? [] : [...new Set(parseRefs(match[1], defined))];
  };
  return { manual: list('manual'), ciJob: list('ci-job') };
}
