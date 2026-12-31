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

/**
 * The changed files that the report should have but does not have (AC-405.3). The gates cannot measure them, so the result must not be
 * `PASSED`. A file counts when it has added lines and its extension is one that the report has. Deleted files, test files,
 * generated files, `package-info.java` and `module-info.java` do not count.
 */
export function filesNotInReport(model: CoverageModel, diff: readonly FileDiff[], known: NeverCovered): string[] {
  const extensions = new Set(model.files.map((file) => posix.extname(file.path)));
  return diff
    .filter((file) => file.status !== 'deleted' && file.added.length > 0 && extensions.has(posix.extname(file.path)))
    .filter((file) => findModelFile(model, file.path) === undefined && !neverInReport(file.path, known))
    .map((file) => file.path);
}

/** The reason text of a check that cannot measure some files. It names at most 20 of them, so the report stays readable. */
export function missingReason(files: readonly string[]): string {
  const rest = files.length > 20 ? ` and ${String(files.length - 20)} more` : '';
  return `changed files are not in the coverage report: ${files.slice(0, 20).join(', ')}${rest}`;
}
