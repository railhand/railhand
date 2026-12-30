import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { readJsonObject, readWorkspaceDirs } from './lib/files.ts';
import { runCapture } from './lib/run.ts';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

/**
 * `npm test`: runs the `test` script of each workspace, some of them at the same time. Each package keeps its own script with
 * its coverage thresholds. The output of a package is printed as one block when its tests end. All packages run also after a
 * failure, and the exit code is 1 when one of them failed.
 */

/** The package with the longest tests starts first, so that it does not run alone at the end. */
const LONGEST = 'packages/core-engine';

/** The longest time of the tests of one package. After it the run is stopped, so that a hanging package cannot block for ever. */
const TIMEOUT_MS = 30 * 60 * 1000;

const MAX_LIMIT = 4;

/** What one test run gave. */
export interface PackageResult {
  readonly code: number;
  readonly output: string;
}

/** What `testWorkspaces` needs. */
export interface TestOptions {
  /** The folders of the workspaces that have tests. */
  readonly dirs: readonly string[];
  /** The number of packages that are tested at the same time. */
  readonly limit: number;
  readonly run: (dir: string) => Promise<PackageResult>;
  readonly log: Log;
}

/**
 * The number of packages at the same time for a computer with `cores` cores: half of them, at most 4. Each package already
 * runs its test files at the same time, so more would only make timing tests unstable.
 */
export function defaultLimit(cores: number): number {
  return Math.min(MAX_LIMIT, Math.ceil(cores / 2));
}

/** Tests one package and prints its output as one block. The first line shows what runs, in case the run stops before the end. */
async function testOne(dir: string, options: TestOptions): Promise<boolean> {
  options.log(`--- ${dir}: started ---`);
  const start = performance.now();
  const { code, output } = await options.run(dir);
  const result = code === 0 ? 'passed' : `failed with exit code ${String(code)}`;
  options.log(`=== ${dir}: ${result} (${String(Math.round((performance.now() - start) / 1000))} s) ===\n${output.trimEnd()}`);
  return code === 0;
}

/** Tests all packages. Returns the exit code: 0 all passed, 1 at least one failed. */
export async function testWorkspaces(options: TestOptions): Promise<number> {
  const queue = [...options.dirs].sort((a, b) => Number(b === LONGEST) - Number(a === LONGEST));
  const failed: string[] = [];
  const lane = async (): Promise<void> => {
    for (let dir = queue.shift(); dir !== undefined; dir = queue.shift()) {
      if (!(await testOne(dir, options))) failed.push(dir);
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.limit, queue.length) }, lane));
  options.log(failed.length === 0 ? `The tests of all ${String(options.dirs.length)} packages passed.` : `The tests failed in: ${failed.sort().join(', ')}`);
  return failed.length === 0 ? 0 : 1;
}

/** The workspace folders that have a `test` script (the same ones as `npm test --workspaces --if-present`). */
async function testedDirs(root: string): Promise<string[]> {
  const dirs: string[] = [];
  for (const dir of await readWorkspaceDirs(root)) {
    const { scripts } = await readJsonObject(join(root, dir, 'package.json'));
    if (typeof scripts === 'object' && scripts !== null && 'test' in scripts) dirs.push(dir);
  }
  return dirs;
}

/** Runs the `test` script of one workspace. npm gets the package name, so it compares no paths (Windows has two forms of a temp path). */
async function npmTest(root: string, dir: string): Promise<PackageResult> {
  const { name } = await readJsonObject(join(root, dir, 'package.json'));
  const result = await runCapture('npm', ['test', `--workspace=${String(name)}`], root, { timeoutMs: TIMEOUT_MS });
  return { code: result.code, output: `${result.stdout.toString('utf8')}${result.stderr}` };
}

/** Command line: `node scripts/test-workspaces.ts [--limit <n>]`. Exit code 2 for a wrong option. */
export async function main(root: string, argv: readonly string[], log: Log): Promise<number> {
  const { values } = parseArgs({ args: [...argv], options: { limit: { type: 'string' } } });
  const limit = values.limit === undefined ? defaultLimit(availableParallelism()) : Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1) {
    log('Usage: npm test -- [--limit=<number of packages at the same time>]');
    return 2;
  }
  return testWorkspaces({ dirs: await testedDirs(root), limit, run: (dir) => npmTest(root, dir), log });
}

if (import.meta.main) {
  process.exitCode = await main(join(import.meta.dirname, '..'), process.argv.slice(2), consoleLog);
}
