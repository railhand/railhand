import type { CoverageModel, FileCoverage } from '@railhand/core-api';
import type { FileDiff } from './diff.ts';

/** Finds the file of the model for a repository path by the longest path suffix match (core-api section 3.6). */
export function findModelFile(model: CoverageModel, path: string): FileCoverage | undefined {
  let best: FileCoverage | undefined;
  for (const file of model.files) {
    if (path !== file.path && !path.endsWith(`/${file.path}`)) continue;
    if (best === undefined || file.path.length > best.path.length) best = file;
  }
  return best;
}

/**
 * The new code coverage in percent: covered added lines divided by coverable added lines (AC-405.1).
 * A line is coverable when the report lists it as covered or missed. Gives `undefined` when no added line is coverable.
 */
export function newCodeCoverage(model: CoverageModel, diff: readonly FileDiff[]): number | undefined {
  let covered = 0;
  let coverable = 0;
  for (const file of diff) {
    const entry = findModelFile(model, file.path);
    if (entry === undefined) continue;
    const hit = new Set(entry.coveredLines);
    const miss = new Set(entry.missedLines);
    for (const added of file.added) {
      if (hit.has(added.line)) {
        covered += 1;
        coverable += 1;
      } else if (miss.has(added.line)) coverable += 1;
    }
  }
  return coverable === 0 ? undefined : (covered / coverable) * 100;
}
