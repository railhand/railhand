import { realpath, rm } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import type { CoverageModel, CoverageReader } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import { analyzeCrap, parseComplexity } from './crap.ts';
import type { CrapAnalysis } from './crap.ts';
import { newCodeCoverage } from './coverage.ts';
import type { CollectedDiff } from './diff.ts';
import { gateFromChecks } from './result.ts';
import { checkOfRun, excerptOfRun, hasCommand, missingCommand, runTool } from './tools.ts';
import type { ToolContext } from './tools.ts';
import type { CheckResult, CrapEntry, GateInput, GateProfile, GateResult } from './types.ts';
import { isRegularFileInside } from '../platform/regular-file.ts';
import { safeGit } from '../platform/safe-git.ts';

/** What Gate 3 needs besides the tool context. */
export interface Gate3Options {
  testMode: GateInput['testMode'];
  changedModules: readonly string[];
  newCodeCoverage: number;
  maxCrap: number;
  readers: readonly CoverageReader[];
  diff: () => Promise<CollectedDiff>;
}

function insideCheckout(checkout: string, path: string): string | undefined {
  const full = resolve(checkout, path);
  const rel = relative(checkout, full);
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? undefined : full;
}

/** Like `insideCheckout`, and the real folder of the path (links resolved) must be inside the real checkout too. A link in the checkout cannot lead out of it. */
async function realInsideCheckout(checkout: string, path: string): Promise<string | undefined> {
  const full = insideCheckout(checkout, path);
  if (full === undefined) return undefined;
  const root = await realpath(checkout).catch(() => checkout);
  let folder = dirname(full);
  for (;;) {
    const real = await realpath(folder).catch(() => undefined);
    if (real !== undefined) return insideCheckout(root, real) === undefined && real !== root ? undefined : full;
    const parent = dirname(folder);
    if (parent === folder) return undefined;
    folder = parent;
  }
}

/** True when the path is the git folder, is inside it, or has tracked files. These are never deleted. A failed `ls-files` counts as tracked (fail closed). */
async function isProtected(ctx: ToolContext, full: string): Promise<boolean> {
  const rel = relative(ctx.checkout, full);
  if (rel.split(/[\\/]/)[0]?.toLowerCase() === '.git') return true;
  const tracked = await safeGit(['ls-files', '--', rel], { cwd: ctx.checkout }).catch(() => 'unknown');
  return tracked.trim() !== '';
}

interface CleanPath {
  field: 'coverageReport' | 'testResults';
  path: string;
}

function cleanPaths(profile: GateProfile): CleanPath[] {
  const paths: CleanPath[] = [];
  if (profile.coverageReport !== undefined) paths.push({ field: 'coverageReport', path: profile.coverageReport });
  for (const path of profile.testResults ?? []) paths.push({ field: 'testResults', path });
  return paths;
}

/** True when the path is the checkout root itself, also through a link. The root is never deleted. */
async function isCheckoutRoot(checkout: string, path: string): Promise<boolean> {
  if (resolve(checkout, path) === resolve(checkout)) return true;
  const root = await realpath(checkout).catch(() => undefined);
  return root !== undefined && (await realpath(resolve(checkout, path)).catch(() => undefined)) === root;
}

/**
 * Deletes the coverage report file and the test result folders of the profile before the run (AC-404.1).
 * A blank path, the checkout root, a path outside the checkout, the git folder or a path with tracked files is an error.
 */
async function cleanBefore(ctx: ToolContext): Promise<CheckResult | undefined> {
  for (const { field, path } of cleanPaths(ctx.profile)) {
    if (path.trim() === '') return { id: 'clean', status: 'ERROR', reason: `the profile field ${field} is blank. Set a path inside the checkout or remove the field` };
    if (await isCheckoutRoot(ctx.checkout, path)) return { id: 'clean', status: 'ERROR', reason: `the profile ${field} path ${path} is the checkout root, so it is not deleted` };
    const full = await realInsideCheckout(ctx.checkout, path);
    if (full === undefined) return { id: 'clean', status: 'ERROR', reason: `the profile ${field} path ${path} is outside the checkout` };
    if (await isProtected(ctx, full)) return { id: 'clean', status: 'ERROR', reason: `the profile ${field} path ${path} is the git folder or has tracked files, so it is not deleted` };
    await rm(full, { recursive: true, force: true });
  }
  return undefined;
}

interface TestLine {
  id: string;
  key: 'fastTest' | 'fullCheck';
  line: string;
  /** The module for `{module}`. It is put in after the command is parsed. */
  module?: string;
}

/**
 * The test commands of the mode. `fastTest` with `{module}` runs once for each changed module. When no module is known, it never runs for the root:
 * `fullCheck` runs instead, and without `fullCheck` the check is `NOT_VERIFIED` (AC-404.2).
 */
function testLines(ctx: ToolContext, options: Gate3Options): TestLine[] | CheckResult {
  const key = options.testMode === 'pre-pr' ? 'fullCheck' : 'fastTest';
  const line = ctx.profile.commands[key];
  if (!hasCommand(line)) return missingCommand('tests');
  if (key === 'fullCheck' || !line.includes('{module}')) return [{ id: 'tests', key, line }];
  if (options.changedModules.length > 0) return options.changedModules.map((module) => ({ id: `tests:${module}`, key, line, module }));
  const full = ctx.profile.commands.fullCheck;
  if (hasCommand(full)) return [{ id: 'tests', key: 'fullCheck', line: full }];
  return { id: 'tests', status: 'NOT_VERIFIED', reason: 'the changed module is not known (no modules table in the profile or a file outside every module), and no fullCheck command' };
}

async function runTests(ctx: ToolContext, options: Gate3Options): Promise<{ checks: CheckResult[]; excerpts: string[] }> {
  const lines = testLines(ctx, options);
  if (!Array.isArray(lines)) return { checks: [lines], excerpts: [''] };
  const checks: CheckResult[] = [];
  const excerpts: string[] = [];
  for (const entry of lines) {
    const run = await runTool(ctx, entry.key, entry.line, entry.module === undefined ? {} : { module: entry.module });
    checks.push(checkOfRun(entry.id, run));
    excerpts.push(excerptOfRun(run));
    if (run.kind !== 'ok') break;
  }
  return { checks, excerpts };
}

type ModelResult = { model: CoverageModel } | { check: CheckResult };

async function readModel(ctx: ToolContext, options: Gate3Options): Promise<ModelResult> {
  const { coverageFormat: format, coverageReport: report } = ctx.profile;
  if (format === undefined || format === '') return { check: { id: 'coverage', status: 'NOT_VERIFIED', reason: 'no coverageFormat in profile' } };
  const reader = options.readers.find((entry) => entry.format === format);
  if (reader === undefined) return { check: { id: 'coverage', status: 'NOT_VERIFIED', reason: `no CoverageReader for ${format}` } };
  if (report === undefined || report === '') return { check: { id: 'coverage', status: 'NOT_VERIFIED', reason: 'no coverageReport in profile' } };
  const full = await realInsideCheckout(ctx.checkout, report);
  const present = full !== undefined && (await isRegularFileInside(ctx.checkout, full));
  if (full === undefined || !present) return { check: { id: 'coverage', status: 'NOT_VERIFIED', reason: `the coverage report ${report} is missing after the build` } };
  try {
    return { model: await reader.read(full) };
  } catch (error) {
    return { check: { id: 'coverage', status: 'ERROR', reason: `cannot read the ${format} report: ${errorMessage(error)}` } };
  }
}

function coverageCheck(value: number | undefined, threshold: number): CheckResult {
  if (value === undefined) return { id: 'coverage', status: 'PASSED', reason: 'no coverable added lines' };
  const text = `new code coverage ${value.toFixed(1)} %`;
  return value < threshold
    ? { id: 'coverage', status: 'FAILED', reason: `${text} is under ${String(threshold)} %` }
    : { id: 'coverage', status: 'PASSED', reason: `${text}, the limit is ${String(threshold)} %` };
}

async function analyze(ctx: ToolContext, model: CoverageModel, diff: CollectedDiff): Promise<{ analysis: CrapAnalysis } | { check: CheckResult }> {
  const first = analyzeCrap(model, diff.files, []);
  const line = ctx.profile.commands.complexity;
  if (first.unmeasured === 0 || !hasCommand(line)) return { analysis: first };
  const run = await runTool(ctx, 'complexity', line);
  if (run.kind !== 'ok') return { check: { ...checkOfRun('crap', run), status: 'ERROR' } };
  return { analysis: analyzeCrap(model, diff.files, parseComplexity(run.output)) };
}

function crapCheck(analysis: CrapAnalysis, max: number): { check: CheckResult; over: CrapEntry[] } {
  const over = analysis.entries.filter((entry) => entry.crap > max);
  if (analysis.entries.length === 0 && analysis.unmeasured > 0) return { check: { id: 'crap', status: 'NOT_VERIFIED', reason: 'no complexity data' }, over };
  if (over.length > 0) {
    const top = over[0];
    return { check: { id: 'crap', status: 'FAILED', reason: `${String(over.length)} methods are over the CRAP limit ${String(max)}, highest ${top?.method ?? ''} with ${top?.crap.toFixed(1) ?? ''}` }, over };
  }
  const note = analysis.unmeasured > 0 ? ` (${String(analysis.unmeasured)} methods have no complexity data)` : '';
  return { check: { id: 'crap', status: 'PASSED', reason: `no changed method is over the CRAP limit ${String(max)}${note}` }, over };
}

async function qualityChecks(ctx: ToolContext, options: Gate3Options): Promise<{ checks: CheckResult[]; percent?: number; over: CrapEntry[] }> {
  const read = await readModel(ctx, options);
  if ('check' in read) return { checks: [read.check, { id: 'crap', status: 'NOT_VERIFIED', reason: 'no coverage model' }], over: [] };
  let diff: CollectedDiff;
  try {
    diff = await options.diff();
  } catch (error) {
    const reason = `cannot read the diff: ${errorMessage(error)}`;
    return { checks: [{ id: 'coverage', status: 'ERROR', reason }, { id: 'crap', status: 'ERROR', reason }], over: [] };
  }
  const value = newCodeCoverage(read.model, diff.files);
  const coverage = coverageCheck(value, options.newCodeCoverage);
  const analyzed = await analyze(ctx, read.model, diff);
  if ('check' in analyzed) return { checks: [coverage, analyzed.check], ...(value === undefined ? {} : { percent: value }), over: [] };
  const crap = crapCheck(analyzed.analysis, options.maxCrap);
  return { checks: [coverage, crap.check], ...(value === undefined ? {} : { percent: value }), over: crap.over };
}

/**
 * Gate 3 (FR-404 to FR-406). It deletes the old coverage report and test results, runs the test command of the mode,
 * and then checks the new code coverage and the CRAP score of the changed methods. A failed test command skips the other checks.
 */
export async function runGate3(ctx: ToolContext, options: Gate3Options): Promise<GateResult> {
  const started = ctx.clock.now().getTime();
  const notRun = ctx.profile.skipTests ?? [];
  const cleanError = await cleanBefore(ctx);
  const finish = (checks: CheckResult[], excerpts: string[], extras: Partial<GateResult> = {}): GateResult =>
    gateFromChecks(3, checks, ctx.clock.now().getTime() - started, excerpts, { notRun: [...notRun], ...extras });
  if (cleanError !== undefined) return finish([cleanError], ['']);
  const tests = await runTests(ctx, options);
  if (tests.checks.some((check) => check.status === 'FAILED' || check.status === 'ERROR')) return finish(tests.checks, tests.excerpts);
  const quality = await qualityChecks(ctx, options);
  const excerpts = [...tests.excerpts, ...quality.checks.map(() => '')];
  return finish([...tests.checks, ...quality.checks], excerpts, { ...(quality.percent === undefined ? {} : { coveragePercent: quality.percent }), crap: quality.over });
}
