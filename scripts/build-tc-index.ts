import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/cli.ts';
import type { PlanRow, TraceRow } from './lib/tc-spec.ts';
import { definedCases, idNumber, parseRefs, planRows, readMarkdown, specialLists, traceRows } from './lib/tc-spec.ts';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

/** Content of `docs/spec/tc-index.json`. */
export interface TcIndex {
  schemaVersion: 1;
  /** Test cases that a person checks. No automatic test is required (test-strategy section 2). */
  manual: string[];
  /** Test cases that a CI job runs. No test file is required. */
  'ci-job': string[];
  /** Each test case ID with its tasks in plan order. A test case is required once its first task is done. */
  tests: Record<string, string[]>;
}

/** The index and facts that tell how good the derivation was. */
export interface BuildResult {
  index: TcIndex;
  /** Test cases without any task. */
  unmapped: string[];
  /** Test cases whose tasks come from a rule of thumb (see `assignRow`). A person should look at these. */
  heuristic: string[];
  /** Problems in the spec: duplicate rows and IDs that are referenced but not defined. */
  warnings: string[];
}

type TaskMap = Map<string, Set<string>>;

function add(map: TaskMap, id: string, tasks: Iterable<string>): void {
  const set = map.get(id) ?? new Set<string>();
  for (const task of tasks) set.add(task);
  map.set(id, set);
}

interface RowPlan {
  /** IDs with their tasks from a note in parentheses. */
  readonly annotated: [string, string[]][];
  /** IDs of this note without a note in parentheses. */
  readonly trailing: string[];
  /** IDs of another note without a task note: the other note decides. */
  readonly foreign: string[];
  readonly used: Set<string>;
}

/**
 * Splits one row into its parts. A task note in parentheses (for example `TC-3 (T-02)`) belongs to
 * the entry before it and to the entries without a note that stand directly before that entry.
 */
function planRow(row: TraceRow, defined: ReadonlyMap<string, string>): RowPlan {
  const annotated: [string, string[]][] = [];
  const foreign: string[] = [];
  const used = new Set<string>();
  let pending: string[] = [];
  for (const segment of row.segments) {
    const local = segment.ids.filter((id) => defined.get(id) === row.file || !defined.has(id));
    if (segment.tasks !== undefined) {
      for (const id of [...pending, ...segment.ids]) annotated.push([id, segment.tasks]);
      segment.tasks.forEach((task) => used.add(task));
      pending = [];
    } else {
      foreign.push(...segment.ids.filter((id) => !local.includes(id)));
      pending.push(...local);
    }
  }
  return { annotated, trailing: pending, foreign, used };
}

/**
 * Tasks of the entries without a note: the tasks of the Task column that no note used.
 * When a row has foreign entries, the tasks of those entries are removed too.
 * Returns the tasks and whether a rule of thumb was needed.
 */
function trailingTasks(row: TraceRow, plan: RowPlan, tasksOf: (id: string) => Set<string>): { tasks: string[]; heuristic: boolean } {
  const taken = new Set(plan.used);
  for (const id of plan.foreign) tasksOf(id).forEach((task) => taken.add(task));
  const rest = row.tasks.filter((task) => !taken.has(task));
  const heuristic = taken.size > 0;
  return { tasks: heuristic && rest.length > 0 ? rest : row.tasks, heuristic };
}

function applyRow(row: TraceRow, plan: RowPlan, map: TaskMap, heuristic: Set<string>): void {
  for (const [id, tasks] of plan.annotated) add(map, id, tasks);
  if (plan.trailing.length === 0) return;
  const { tasks, heuristic: guessed } = trailingTasks(row, plan, (id) => map.get(id) ?? new Set());
  for (const id of plan.trailing) {
    add(map, id, tasks);
    if (guessed) heuristic.add(id);
  }
}

function applyPlan(rows: PlanRow[], defined: ReadonlyMap<string, string>, map: TaskMap, warnings: string[]): Map<string, Set<string>> {
  const excluded = new Map<string, Set<string>>();
  for (const row of rows) {
    const not = [...row.text.matchAll(/\(not ([^)]*)\)/g)].flatMap((m) => parseRefs(m[1] ?? '', defined));
    excluded.set(row.id, new Set(not));
    const positive = parseRefs(row.text.replace(/\(not [^)]*\)/g, ''), defined);
    for (const id of positive) {
      if (defined.has(id)) add(map, id, [row.id]);
      else warnings.push(`${id} is named in the plan for ${row.id} but has no test case row`);
    }
  }
  return excluded;
}

function sortTasks(tasks: Set<string>, order: string[], excluded: Map<string, Set<string>>, id: string): string[] {
  const position = (task: string): number => {
    const at = order.indexOf(task);
    return at >= 0 ? at : order.length + Number(task.slice(2));
  };
  return [...tasks].filter((task) => excluded.get(task)?.has(id) !== true).sort((a, b) => position(a) - position(b));
}

/** Derives the test case index from the spec folder (`docs/spec`). */
export async function buildTcIndex(specDir: string): Promise<BuildResult> {
  const files = await readMarkdown(specDir);
  const { defined, duplicates } = definedCases(files);
  const warnings = duplicates.map((id) => `${id} has more than one test case row`);
  const rows = [...files].flatMap(([file, text]) => traceRows(file, text, defined));
  for (const row of rows) {
    for (const segment of row.segments) {
      for (const id of segment.ids) if (!defined.has(id)) warnings.push(`${id} is named in ${row.file} but has no test case row`);
    }
  }
  const map: TaskMap = new Map();
  const heuristic = new Set<string>();
  const plans = rows.map((row) => ({ row, plan: planRow(row, defined) }));
  const deferred = plans.filter(({ plan }) => plan.foreign.length > 0);
  for (const { row, plan } of plans) if (plan.foreign.length === 0) applyRow(row, plan, map, heuristic);
  const planTable = planRows(files.get('plan.md') ?? '');
  const excluded = applyPlan(planTable, defined, map, warnings);
  for (const { row, plan } of deferred) applyRow(row, plan, map, heuristic);
  const order = planTable.map((row) => row.id);
  const tests: Record<string, string[]> = {};
  for (const id of [...defined.keys()].sort((a, b) => idNumber(a) - idNumber(b))) {
    tests[id] = sortTasks(map.get(id) ?? new Set(), order, excluded, id);
  }
  const lists = specialLists(files.get('test-strategy.md') ?? '', defined);
  const index: TcIndex = { schemaVersion: 1, manual: lists.manual, 'ci-job': lists.ciJob, tests };
  const unmapped = Object.keys(tests).filter((id) => tests[id]?.length === 0);
  return { index, unmapped, heuristic: [...heuristic].sort((a, b) => idNumber(a) - idNumber(b)), warnings };
}

/** Formats the index as JSON with one line per test case. */
export function formatIndex(index: TcIndex): string {
  const list = (items: string[]): string => `[${items.map((item) => JSON.stringify(item)).join(', ')}]`;
  const tests = Object.entries(index.tests).map(([id, tasks]) => `    ${JSON.stringify(id)}: ${list(tasks)}`);
  return [
    '{',
    `  "schemaVersion": ${String(index.schemaVersion)},`,
    `  "manual": ${list(index.manual)},`,
    `  "ci-job": ${list(index['ci-job'])},`,
    '  "tests": {',
    tests.join(',\n'),
    '  }',
    '}',
    '',
  ].join('\n');
}

/**
 * Command line: `build-tc-index [--spec <folder>] [--out <file>] [--check]`.
 * Writes `<spec>/tc-index.json`. With `--check` it writes nothing and returns 1 when the file differs.
 */
export async function main(argv: string[], log: Log): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { spec: { type: 'string' }, out: { type: 'string' }, check: { type: 'boolean' } },
  });
  const spec = resolve(values.spec ?? join(REPO_ROOT, 'docs', 'spec'));
  const out = resolve(values.out ?? join(spec, 'tc-index.json'));
  let result: BuildResult;
  try {
    result = await buildTcIndex(spec);
  } catch (error) {
    log(`Cannot read the spec folder ${spec}: ${(error as Error).message}`);
    return 2;
  }
  const text = formatIndex(result.index);
  const count = Object.keys(result.index.tests).length;
  log(`${String(count)} test cases, ${String(result.unmapped.length)} without a task, ${String(result.heuristic.length)} with a rule of thumb`);
  result.unmapped.forEach((id) => { log(`no task: ${id}`); });
  result.warnings.forEach((warning) => { log(`warning: ${warning}`); });
  if (values.check === true) {
    const current = await readFile(out, 'utf8').catch(() => '');
    if (current === text) return 0;
    log(`${out} is out of date. Run "npm run tc-index" and commit the result.`);
    return 1;
  }
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, text);
  log(`written ${out}`);
  return 0;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), consoleLog);
}
