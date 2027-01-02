import { stripComments } from './comments.ts';
import type { FileDiff } from './diff.ts';
import { globMatch, matchesAny } from './glob.ts';
import type { TestPatterns } from './patterns.ts';
import { gateFromChecks, NO_COMMAND } from './result.ts';
import type { FileSource } from './test-sources.ts';
import { namesOf } from './uncovered.ts';
import type { CheckResult, GateProfile, GateResult, PartPlan, PlanTouches, TouchConflict, Violation } from './types.ts';

/** The settings of the safety check that do not come from the profile or the plan. */
export interface SafetyOptions {
  maxDiffLines: number;
  patterns: TestPatterns;
  /** Paths from `overrides.md`. */
  overridePaths: readonly string[];
  /** Files that the format command changed. They do not need to be in `touches`. */
  formatChanged: readonly string[];
  /** True when `commands.licenses` is set. The runner runs it, this check only reports a missing command. */
  hasLicensesCommand: boolean;
  /** The whole text of the changed test files. Without it only the lines of the diff are compared. */
  testSources?: ReadonlyMap<string, FileSource>;
  /** Changed test files that are too large to compare. */
  uncompared?: readonly string[];
}

function check(id: string, violations: readonly Violation[], passed: string): CheckResult {
  if (violations.length === 0) return { id, status: 'PASSED', reason: passed };
  return { id, status: 'FAILED', reason: violations.map((entry) => entry.detail).join('. ') };
}

/** The `touches` check names each file once and cuts a long list, because its reason goes to the people (AC-408.10). */
function touchesCheck(violations: readonly Violation[], part: number): CheckResult {
  const paths = violations.flatMap((entry) => entry.path ?? []);
  if (paths.length === 0) return { id: 'touches', status: 'PASSED', reason: 'all changed files are in touches' };
  return { id: 'touches', status: 'FAILED', reason: `${namesOf(paths)} ${paths.length === 1 ? 'is' : 'are'} not in the touches of part ${String(part)}` };
}

/** The plan of the part has no tasks, so the files can not be compared with `touches`. This is a warning, a fix agent can not repair it. */
function noPlanCheck(part: number): CheckResult {
  return { id: 'touches', status: 'NOT_VERIFIED', reason: `the plan of part ${String(part)} has no tasks, so touches can not be checked` };
}

/** Test files whose lines are not all known. A lost or skipped test in them is not found, so the check does not pass. */
function uncheckedTests(diff: readonly FileDiff[], options: SafetyOptions): string[] {
  const unread = diff.filter((file) => file.unread === true && languageOf(options.patterns, file.path) !== undefined).map((file) => file.path);
  return [...unread, ...(options.uncompared ?? [])];
}

function diffSize(diff: readonly FileDiff[], max: number): Violation[] {
  const total = diff.reduce((sum, file) => sum + file.addedCount + file.removedCount, 0);
  return total > max ? [{ rule: 'diff-size', detail: `the diff has ${String(total)} added and deleted lines, the limit is ${String(max)}` }] : [];
}

/** `tooComplex` is the answer of a pattern that is not a real glob (D-139). */
function isUnder(path: string, entry: string, tooComplex = true): boolean {
  return globMatch(entry, path, tooComplex) || path.startsWith(`${entry.replace(/\/$/, '')}/`) || path === entry;
}

function protectedPaths(diff: readonly FileDiff[], profile: GateProfile, overrides: readonly string[]): Violation[] {
  const rules: { name: string; entries: readonly string[] }[] = [
    { name: 'a file under .github/', entries: ['.github/'] },
    { name: 'a protected path', entries: profile.protectedPaths ?? [] },
    { name: 'a path of overrides.md', entries: overrides },
    { name: 'a generated path', entries: profile.generatedPaths ?? [] },
  ];
  const found: Violation[] = [];
  for (const file of diff) {
    for (const path of [file.path, ...(file.oldPath === undefined ? [] : [file.oldPath])]) {
      const rule = rules.find((entry) => entry.entries.some((pattern) => isUnder(path, pattern)));
      if (rule !== undefined) {
        found.push({ rule: 'protected-path', path, detail: `${path} is ${rule.name}` });
        break;
      }
    }
  }
  return found;
}

type Language = TestPatterns['languages'][number];

/** The lines that hold a test case. A test that is turned into a comment does not count, so it is a removed test. */
function countCases(lines: readonly { text: string }[], language: Language): number {
  const matches = (patterns: readonly RegExp[], text: string): boolean => patterns.some((pattern) => pattern.test(text));
  return lines.filter((line) => matches(language.cases, line.text) && !matches(language.comments, line.text)).length;
}

function languageOf(patterns: TestPatterns, path: string): Language | undefined {
  return patterns.languages.find((entry) => matchesAny(entry.files, path));
}

function activeCases(path: string, text: string, language: Language): number {
  return countCases(stripComments(path, text).split('\n').map((line) => ({ text: line })), language);
}

/**
 * Says how the file lost test cases, or `undefined`. The lines of the diff do not change when a new block comment hides old tests,
 * so the whole file is compared without its comments too.
 */
function fewerCases(file: FileDiff, language: Language, source: FileSource | undefined): string | undefined {
  const removed = countCases(file.removed, language);
  const added = countCases(file.added, language);
  if (removed > added) return `${String(removed)} removed, ${String(added)} added`;
  if (source === undefined) return undefined;
  const before = activeCases(file.oldPath ?? file.path, source.before, language);
  const after = activeCases(file.path, source.after, language);
  return before > after ? `${String(before)} before, ${String(after)} after, without the tests in comments` : undefined;
}

function testRules(diff: readonly FileDiff[], patterns: TestPatterns, sources: SafetyOptions['testSources']): Violation[] {
  const found: Violation[] = [];
  for (const file of diff) {
    const newLanguage = languageOf(patterns, file.path);
    const oldLanguage = file.oldPath === undefined ? undefined : languageOf(patterns, file.oldPath);
    if (newLanguage === undefined && oldLanguage !== undefined && file.oldPath !== undefined) {
      found.push({ rule: 'test-deleted', path: file.oldPath, detail: `the diff renames the test file ${file.oldPath} to ${file.path}, which is not a test file name` });
    }
    const language = newLanguage ?? oldLanguage;
    if (language === undefined) continue;
    if (file.status === 'deleted') found.push({ rule: 'test-deleted', path: file.path, detail: `the diff deletes the test file ${file.path}` });
    const skip = file.added.find((line) => language.skips.some((pattern) => pattern.test(line.text)));
    if (skip !== undefined) found.push({ rule: 'test-skip', path: file.path, line: skip.line, detail: `${file.path} line ${String(skip.line)} adds the skip marker "${skip.text.trim()}" (${language.id})` });
    const fewer = file.status === 'deleted' ? undefined : fewerCases(file, language, sources?.get(file.path));
    if (fewer !== undefined) found.push({ rule: 'test-fewer', path: file.path, detail: `${file.path} has fewer test cases (${fewer})` });
  }
  return found;
}

function dirOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index + 1);
}

function inTouches(path: string, touches: readonly string[], tooComplex: boolean): boolean {
  return touches.some((entry) => isUnder(path, entry, tooComplex));
}

function buildFileOfLock(path: string, patterns: TestPatterns): string | undefined {
  const name = path.slice(dirOf(path).length);
  const build = patterns.lockFiles[name];
  return build === undefined ? undefined : dirOf(path) + build;
}

function touchRules(diff: readonly FileDiff[], plan: PartPlan, others: readonly PlanTouches[], options: SafetyOptions): { violations: Violation[]; conflicts: TouchConflict[] } {
  const violations: Violation[] = [];
  const conflicts: TouchConflict[] = [];
  if (plan.noPlan === true) return { violations, conflicts };
  for (const file of diff) {
    // A rename changes the old path too (AC-408.6), so both paths must be in touches.
    for (const path of [file.path, ...(file.oldPath === undefined ? [] : [file.oldPath])]) {
      const lockOf = buildFileOfLock(path, options.patterns);
      // Here a match allows the change, and for the other parts below a match means a conflict, the careful answer of each.
      const allowed = inTouches(path, plan.touches, false) || options.formatChanged.includes(path) || (lockOf !== undefined && inTouches(lockOf, plan.touches, false));
      if (allowed) continue;
      violations.push({ rule: 'touches', path, detail: `${path} is not in the touches of part ${String(plan.part)}` });
      for (const other of others) if (other.part !== plan.part && inTouches(path, other.touches, true)) conflicts.push({ path, part: other.part });
    }
  }
  return { violations, conflicts };
}

/** A build or lock file whose lines are not known counts as adding a dependency, so the licenses are checked. */
function addsDependency(diff: readonly FileDiff[], patterns: TestPatterns): boolean {
  return diff.some((file) =>
    patterns.dependencies.some((entry) => matchesAny(entry.files, file.path) && (file.unread === true || file.added.some((line) => entry.added.some((pattern) => pattern.test(line.text))))),
  );
}

/**
 * The deterministic checks of Gate 5 on the diff (FR-408, without the secret scan and the license command, which the runner does).
 * `NOT_VERIFIED` comes from a dependency change with no `commands.licenses` (AC-408.5), from a plan with no tasks (`touches`) and
 * from test files that could not be checked (`tests`). It does not fail the gate.
 */
export function checkSafety(diff: readonly FileDiff[], profile: GateProfile, plan: PartPlan, others: readonly PlanTouches[], options: SafetyOptions): GateResult {
  const touches = touchRules(diff, plan, others, options);
  const rules: [string, Violation[], string][] = [
    ['diff-size', diffSize(diff, options.maxDiffLines), 'the diff is small enough'],
    ['protected-paths', protectedPaths(diff, profile, options.overridePaths), 'no protected path changed'],
    ['tests', testRules(diff, options.patterns, options.testSources), 'no test was deleted, lowered or skipped'],
  ];
  const unchecked = uncheckedTests(diff, options);
  const checks = rules.map(([id, violations, passed]) => {
    if (id === 'tests' && violations.length === 0 && unchecked.length > 0) {
      return { id, status: 'NOT_VERIFIED' as const, reason: `test files are too large or not readable to check: ${namesOf(unchecked)}` };
    }
    return check(id, violations, passed);
  });
  checks.push(plan.noPlan === true ? noPlanCheck(plan.part) : touchesCheck(touches.violations, plan.part));
  const adds = addsDependency(diff, options.patterns);
  if (adds && !options.hasLicensesCommand) checks.push({ id: 'licenses', status: 'NOT_VERIFIED', reason: NO_COMMAND });
  return gateFromChecks(5, checks, 0, [], {
    violations: [...rules.flatMap(([, violations]) => violations), ...touches.violations],
    conflicts: touches.conflicts,
    addsDependency: adds,
  });
}
