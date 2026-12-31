import { posix } from 'node:path';
import type { CoverageModel } from '@railhand/core-api';
import { findModelFile } from './coverage.ts';
import type { FileDiff } from './diff.ts';
import { globMatch, matchesAny } from './glob.ts';
import type { TestPatterns } from './patterns.ts';

/** Test source folders of Gradle and Maven, such as `src/test/`, `src/integrationTest/` or `src/testFixtures/`. */
const TEST_SOURCE_SET = /(^|\/)src\/(test|testFixtures|\w+Test)\//;

/** Java files that describe a package or a module. They have no code, so a coverage tool never lists them. */
const NO_CODE_FILES: ReadonlySet<string> = new Set(['package-info.java', 'module-info.java']);

/** What `filesNotInReport` needs to know about files that no report ever has. */
export interface NeverCovered {
  patterns: TestPatterns;
  /** `generatedPaths` of the profile: globs, files or folders. */
  generatedPaths: readonly string[];
}

function isGenerated(path: string, entries: readonly string[]): boolean {
  // A match hides the file from the coverage check, so a pattern that is not a real glob matches nothing.
  return entries.some((entry) => globMatch(entry, path, false) || path.startsWith(`${entry.replace(/\/$/, '')}/`));
}

function neverInReport(path: string, known: NeverCovered): boolean {
  if (NO_CODE_FILES.has(posix.basename(path)) || TEST_SOURCE_SET.test(path)) return true;
  return known.patterns.languages.some((language) => matchesAny(language.files, path)) || isGenerated(path, known.generatedPaths);
}

/** The changed files that a coverage report can be expected to know: not deleted, of a type that the report has, and able to be in it. */
function measurable(model: CoverageModel, diff: readonly FileDiff[], known: NeverCovered): FileDiff[] {
  const extensions = new Set(model.files.map((file) => posix.extname(file.path)));
  return diff.filter((file) => file.status !== 'deleted' && extensions.has(posix.extname(file.path)) && !neverInReport(file.path, known));
}

/**
 * The changed files that the report should have but does not have (AC-405.3). The gates cannot measure them, so the result must not be
 * `PASSED`. A file counts when it has added lines and its extension is one that the report has. Deleted files, test files,
 * generated files, `package-info.java` and `module-info.java` do not count.
 */
export function filesNotInReport(model: CoverageModel, diff: readonly FileDiff[], known: NeverCovered): string[] {
  return measurable(model, diff, known)
    .filter((file) => file.added.length > 0 && findModelFile(model, file.path) === undefined)
    .map((file) => file.path);
}

/** At most 20 names and the number of the others, so a report stays readable. */
export function namesOf(files: readonly string[]): string {
  const rest = files.length > 20 ? ` and ${String(files.length - 20)} more` : '';
  return `${files.slice(0, 20).join(', ')}${rest}`;
}

/**
 * Why some changed files cannot be measured, or `undefined`: a file that is not in the report, or a new file whose lines are not
 * known (AC-408.8). The second kind counts also when the report has the file, because its added lines are not known.
 */
export function unmeasuredReason(model: CoverageModel, diff: readonly FileDiff[], known: NeverCovered): string | undefined {
  const missing = filesNotInReport(model, diff, known);
  const unread = measurable(model, diff, known).filter((file) => file.unread === true).map((file) => file.path);
  const reasons = [
    ...(missing.length === 0 ? [] : [`changed files are not in the coverage report: ${namesOf(missing)}`]),
    ...(unread.length === 0 ? [] : [`new files are too large or not readable to measure: ${namesOf(unread)}`]),
  ];
  return reasons.length === 0 ? undefined : reasons.join('. ');
}
