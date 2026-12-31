import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRegularFileInside } from '../platform/regular-file.ts';
import { safeGit } from '../platform/safe-git.ts';
import { collectDiff, MAX_LINES_BYTES } from './diff.ts';
import type { CollectedDiff, FileDiff } from './diff.ts';
import { matchesAny } from './glob.ts';
import { loadPatterns } from './patterns.ts';
import type { TestPatterns } from './patterns.ts';

/** The whole text of a changed test file, in the merge base and in the checkout. */
export interface FileSource {
  before: string;
  after: string;
}

/** The diff with the texts that the test checks of Gate 5 need. `testSources` has the changed test files by their new path. */
export interface GateDiff extends CollectedDiff {
  testSources: ReadonlyMap<string, FileSource>;
}

function isChangedTest(file: FileDiff, patterns: TestPatterns): boolean {
  if (file.status !== 'modified' && file.status !== 'renamed') return false;
  return patterns.languages.some((language) => [file.path, file.oldPath].some((path) => path !== undefined && matchesAny(language.files, path)));
}

/** The text of a file of the checkout. A link, a submodule and a very large file give `undefined`. */
async function workingText(checkout: string, path: string): Promise<string | undefined> {
  const full = join(checkout, path);
  if (!(await isRegularFileInside(checkout, full)) || (await lstat(full)).size > MAX_LINES_BYTES) return undefined;
  return readFile(full, 'utf8');
}

/**
 * Collects the diff (see `collectDiff`) and reads the old and new text of each changed test file, at the same time, so all gates
 * see one state. A diff alone does not show that a new block comment now hides unchanged lines (AC-408.3).
 */
export async function collectGateDiff(checkout: string, baseRef: string): Promise<GateDiff> {
  const diff = await collectDiff(checkout, baseRef);
  const patterns = await loadPatterns();
  const testSources = new Map<string, FileSource>();
  for (const file of diff.files.filter((entry) => isChangedTest(entry, patterns))) {
    const after = await workingText(checkout, file.path);
    if (after === undefined) continue;
    const before = await safeGit(['cat-file', 'blob', `${diff.mergeBase}:${file.oldPath ?? file.path}`], { cwd: checkout });
    testSources.set(file.path, { before, after });
  }
  return { ...diff, testSources };
}
