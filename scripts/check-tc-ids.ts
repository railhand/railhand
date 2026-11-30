import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runCheckCli } from './lib/cli.ts';
import { listRepoFiles, readJson } from './lib/files.ts';
import { findTestNames } from './lib/ts-scan.ts';
import type { Check } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

const INDEX_FILE = 'docs/spec/tc-index.json';
const DONE_FILE = 'docs/tasks-done.json';
const TASK_ID = /^T-\d{2}$/;
const TC_ID = /\bTC-\d+\b/g;

interface Index {
  tests: Record<string, string[]>;
  manual: Set<string>;
  ciJob: Set<string>;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

async function loadIndex(root: string, findings: string[]): Promise<Index | undefined> {
  try {
    const raw = (await readJson(join(root, INDEX_FILE))) as Record<string, unknown>;
    const tests: Record<string, string[]> = {};
    for (const [id, tasks] of Object.entries((raw.tests ?? {}) as Record<string, unknown>)) tests[id] = stringList(tasks);
    return { tests, manual: new Set(stringList(raw.manual)), ciJob: new Set(stringList(raw['ci-job'])) };
  } catch (error) {
    findings.push(`${INDEX_FILE}: cannot read (${(error as Error).message})`);
    return undefined;
  }
}

async function loadDone(root: string, findings: string[]): Promise<Set<string> | undefined> {
  let raw: unknown;
  try {
    raw = await readJson(join(root, DONE_FILE));
  } catch (error) {
    findings.push(`${DONE_FILE}: cannot read (${(error as Error).message})`);
    return undefined;
  }
  if (!Array.isArray(raw)) {
    findings.push(`${DONE_FILE}: must be an array of task IDs`);
    return undefined;
  }
  const done = new Set<string>();
  for (const entry of raw as unknown[]) {
    if (typeof entry !== 'string' || !TASK_ID.test(entry)) {
      findings.push(`${DONE_FILE}: entry "${String(entry)}" is not a task ID like T-00`);
    } else if (done.has(entry)) {
      findings.push(`${DONE_FILE}: duplicate entry "${entry}"`);
    } else {
      done.add(entry);
    }
  }
  return done;
}

async function collectTestIds(root: string, index: Index, findings: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  const files = (await listRepoFiles(root)).filter((f) => f.endsWith('.test.ts') && !f.startsWith('fixtures/'));
  for (const file of files) {
    for (const { name, line, skipped } of findTestNames(await readFile(join(root, file), 'utf8'))) {
      if (skipped) continue;
      for (const id of name.match(TC_ID) ?? []) {
        if (index.tests[id] === undefined) findings.push(`${file}:${String(line)}: unknown test case ID ${id}`);
        else found.add(id);
      }
    }
  }
  return found;
}

/**
 * Checks the test case IDs in test names against `docs/spec/tc-index.json` (test-strategy section 2).
 * Fails when a test name has an unknown ID, or when a test case whose first task is in
 * `docs/tasks-done.json` has no test with its ID. Manual and `ci-job` test cases are not required.
 * Only literal test names are read. Skipped and todo tests do not count.
 */
export const checkTcIds: Check = async (root) => {
  const findings: string[] = [];
  const index = await loadIndex(root, findings);
  const done = await loadDone(root, findings);
  if (index === undefined) return { name: 'check-tc-ids', findings };
  const found = await collectTestIds(root, index, findings);
  for (const [id, tasks] of Object.entries(index.tests)) {
    const first = tasks[0];
    const required = first !== undefined && done?.has(first) === true && !index.manual.has(id) && !index.ciJob.has(id);
    if (required && !found.has(id)) findings.push(`${id}: no test with this ID (task ${first} is done)`);
  }
  return { name: 'check-tc-ids', findings };
};

if (import.meta.main) {
  process.exitCode = await runCheckCli(checkTcIds, process.argv.slice(2), process.env, consoleLog);
}
