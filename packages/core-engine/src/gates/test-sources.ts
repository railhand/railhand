import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRegularFileInside } from '../platform/regular-file.ts';
import { safeGit } from '../platform/safe-git.ts';
import { collectDiff } from './diff.ts';
import type { CollectedDiff, FileDiff } from './diff.ts';
import { matchesAny } from './glob.ts';
import { loadPatterns } from './patterns.ts';
import type { TestPatterns } from './patterns.ts';

/**
 * A test file whose old or new text is over the first limit is not compared, and neither are the files after the second limit
 * for all texts together. So the texts cannot use all the memory.
 */
const MAX_SOURCE_BYTES = 2_000_000;
const MAX_ALL_SOURCES_BYTES = 50_000_000;

/** The whole text of a changed test file, in the merge base and in the checkout. */
export interface FileSource {
  before: string;
  after: string;
}

/**
 * The diff with the texts that the test checks of Gate 5 need. `testSources` has the changed test files by their new path,
 * `uncompared` names the changed test files that are too large for it.
 */
export interface GateDiff extends CollectedDiff {
  testSources: ReadonlyMap<string, FileSource>;
  uncompared: readonly string[];
}

function isChangedTest(file: FileDiff, patterns: TestPatterns): boolean {
  if (file.status !== 'modified' && file.status !== 'renamed') return false;
  return patterns.languages.some((language) => [file.path, file.oldPath].some((path) => path !== undefined && matchesAny(language.files, path)));
}

/** The size of a file of the checkout. A link and a submodule give `undefined`, because they hold no test cases. */
async function workingSize(checkout: string, path: string): Promise<number | undefined> {
  const full = join(checkout, path);
  return (await isRegularFileInside(checkout, full)) ? (await lstat(full)).size : undefined;
}

/**
 * Collects the diff (see `collectDiff`) and reads the old and new text of each changed test file, at the same time, so all gates
 * see one state. A diff alone does not show that a new block comment now hides unchanged lines (AC-408.3).
 */
export async function collectGateDiff(checkout: string, baseRef: string): Promise<GateDiff> {
  const diff = await collectDiff(checkout, baseRef);
  const patterns = await loadPatterns();
  const testSources = new Map<string, FileSource>();
  const uncompared: string[] = [];
  let left = MAX_ALL_SOURCES_BYTES;
  for (const file of diff.files.filter((entry) => isChangedTest(entry, patterns))) {
    const size = await workingSize(checkout, file.path);
    if (size === undefined) continue;
    const blob = `${diff.mergeBase}:${file.oldPath ?? file.path}`;
    const oldSize = Number(await safeGit(['cat-file', '-s', blob], { cwd: checkout }));
    if (Math.max(oldSize, size) > MAX_SOURCE_BYTES || oldSize + size > left) {
      uncompared.push(file.path);
      continue;
    }
    left -= oldSize + size;
    testSources.set(file.path, { before: await safeGit(['cat-file', 'blob', blob], { cwd: checkout }), after: await readFile(join(checkout, file.path), 'utf8') });
  }
  return { ...diff, testSources, uncompared };
}
