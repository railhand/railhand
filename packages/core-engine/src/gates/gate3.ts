import type { CoverageModel, CoverageReader } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import { cleanBefore, realInsideCheckout } from './clean.ts';
import { analyzeCrap, parseComplexity } from './crap.ts';
import type { CrapAnalysis } from './crap.ts';
import { newCodeCoverage } from './coverage.ts';
import type { CollectedDiff } from './diff.ts';
import { loadPatterns } from './patterns.ts';
import { gateFromChecks } from './result.ts';
import { checkOfRun, excerptOfRun, hasCommand, missingCommand, runTool } from './tools.ts';
import type { ToolContext } from './tools.ts';
import type { CheckResult, CrapEntry, GateInput, GateResult } from './types.ts';
import { filesNotInReport, missingReason } from './uncovered.ts';
import { isRegularFileInside } from '../platform/regular-file.ts';

/** What Gate 3 needs besides the tool context. */
export interface Gate3Options {
  testMode: GateInput['testMode'];
  changedModules: readonly string[];
  newCodeCoverage: number;
  maxCrap: number;
  readers: readonly CoverageReader[];
  diff: () => Promise<CollectedDiff>;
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
    excerpts.push(excerptOfRun(ctx, run));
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

/** `missing` are the changed files that the report does not have. They turn a good result into `NOT_VERIFIED`, never a failed one. */
function coverageCheck(value: number | undefined, threshold: number, missing: readonly string[]): CheckResult {
  const text = value === undefined ? '' : `new code coverage ${value.toFixed(1)} %`;
  if (value !== undefined && value < threshold) return { id: 'coverage', status: 'FAILED', reason: `${text} is under ${String(threshold)} %` };
  if (missing.length > 0) return { id: 'coverage', status: 'NOT_VERIFIED', reason: missingReason(missing) };
  if (value === undefined) return { id: 'coverage', status: 'PASSED', reason: 'no coverable added lines' };
  return { id: 'coverage', status: 'PASSED', reason: `${text}, the limit is ${String(threshold)} %` };
}

async function analyze(ctx: ToolContext, model: CoverageModel, diff: CollectedDiff): Promise<{ analysis: CrapAnalysis } | { check: CheckResult }> {
  const first = analyzeCrap(model, diff.files, []);
  const line = ctx.profile.commands.complexity;
  if (first.unmeasured === 0 || !hasCommand(line)) return { analysis: first };
  const run = await runTool(ctx, 'complexity', line);
  if (run.kind !== 'ok') return { check: { ...checkOfRun('crap', run), status: 'ERROR' } };
  return { analysis: analyzeCrap(model, diff.files, parseComplexity(run.output)) };
}

function crapCheck(analysis: CrapAnalysis, max: number, missing: readonly string[]): { check: CheckResult; over: CrapEntry[] } {
  const over = analysis.entries.filter((entry) => entry.crap > max);
  if (analysis.entries.length === 0 && analysis.unmeasured > 0) return { check: { id: 'crap', status: 'NOT_VERIFIED', reason: 'no complexity data' }, over };
  if (over.length > 0) {
    const top = over[0];
    return { check: { id: 'crap', status: 'FAILED', reason: `${String(over.length)} methods are over the CRAP limit ${String(max)}, highest ${top?.method ?? ''} with ${top?.crap.toFixed(1) ?? ''}` }, over };
  }
  if (missing.length > 0) return { check: { id: 'crap', status: 'NOT_VERIFIED', reason: missingReason(missing) }, over };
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
  const missing = filesNotInReport(read.model, diff.files, { patterns: await loadPatterns(), generatedPaths: ctx.profile.generatedPaths ?? [] });
  const coverage = coverageCheck(value, options.newCodeCoverage, missing);
  const analyzed = await analyze(ctx, read.model, diff);
  if ('check' in analyzed) return { checks: [coverage, analyzed.check], ...(value === undefined ? {} : { percent: value }), over: [] };
  const crap = crapCheck(analyzed.analysis, options.maxCrap, missing);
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
  if (cleanError !== undefined) return finish([cleanError.check], [''], { errorKind: cleanError.errorKind });
  const tests = await runTests(ctx, options);
  if (tests.checks.some((check) => check.status === 'FAILED' || check.status === 'ERROR')) return finish(tests.checks, tests.excerpts);
  const quality = await qualityChecks(ctx, options);
  const excerpts = [...tests.excerpts, ...quality.checks.map(() => '')];
  return finish([...tests.checks, ...quality.checks], excerpts, { ...(quality.percent === undefined ? {} : { coveragePercent: quality.percent }), crap: quality.over });
}
