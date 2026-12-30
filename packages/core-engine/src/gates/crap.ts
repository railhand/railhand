import type { CoverageModel, FileCoverage, MethodCoverage } from '@railhand/core-api';
import type { FileDiff } from './diff.ts';
import { findModelFile } from './coverage.ts';
import type { CrapEntry } from './types.ts';

/** One row of the output of `commands.complexity` (FR-406). */
export interface ComplexityRow {
  path: string;
  method: string;
  firstLine: number;
  complexity: number;
}

/** CRAP = CC^2 * (1 - coverage)^3 + CC, with the coverage from 0 to 1 (AC-406.1). */
export function crap(complexity: number, coverage: number): number {
  return complexity ** 2 * (1 - coverage) ** 3 + complexity;
}

/** Reads the JSON lines of `commands.complexity`. A line that is not a valid row is skipped. */
export function parseComplexity(output: string): ComplexityRow[] {
  const rows: ComplexityRow[] = [];
  for (const line of output.split('\n')) {
    const text = line.trim();
    if (!text.startsWith('{')) continue;
    try {
      const value = JSON.parse(text) as Partial<ComplexityRow>;
      const { path, method, firstLine, complexity } = value;
      if (typeof path === 'string' && typeof method === 'string' && typeof firstLine === 'number' && Number.isInteger(firstLine) && typeof complexity === 'number') {
        rows.push({ path: path.replaceAll('\\', '/'), method, firstLine, complexity });
      }
    } catch {
      // not a JSON line, skip it
    }
  }
  return rows;
}

function sameFile(rowPath: string, diffPath: string): boolean {
  return rowPath === diffPath || diffPath.endsWith(`/${rowPath}`) || rowPath.endsWith(`/${diffPath}`);
}

/**
 * The row of `commands.complexity` for a method: the row of its first line. Without one, the row with its name, but only when
 * one row of the file has this name. Else a simple method with the same name could hide a complex one.
 */
function rowOf(rows: readonly ComplexityRow[], path: string, method: MethodCoverage): ComplexityRow | undefined {
  const ofFile = rows.filter((row) => sameFile(row.path, path));
  const named = ofFile.filter((row) => row.method === method.name);
  return ofFile.find((row) => row.firstLine === method.firstLine) ?? (named.length === 1 ? named[0] : undefined);
}

/** The methods that overlap an added line: the ones with a CRAP score (highest first), and the number of methods without complexity data. */
export interface CrapAnalysis {
  entries: CrapEntry[];
  unmeasured: number;
}

/**
 * The last line of a method that holds code. The reader gives a method the lines up to the next method, so the Javadoc and the signature
 * of the next method belong to it. A line that holds no code must not make the method changed. Without code lines the reader value stays.
 */
function lastCodeLine(file: FileCoverage, method: MethodCoverage): number {
  const inside = [...file.coveredLines, ...file.missedLines].filter((line) => line >= method.firstLine && line <= method.lastLine);
  return inside.length === 0 ? method.lastLine : Math.max(...inside);
}

/** Looks at each method that overlaps an added line (AC-406.1). The complexity comes from the model first, then from the rows of `commands.complexity`. */
export function analyzeCrap(model: CoverageModel, diff: readonly FileDiff[], rows: readonly ComplexityRow[]): CrapAnalysis {
  const entries: CrapEntry[] = [];
  let unmeasured = 0;
  for (const file of diff) {
    const covered = findModelFile(model, file.path);
    if (covered === undefined) continue;
    const lines = file.added.map((line) => line.line);
    for (const method of covered.methods) {
      const last = lastCodeLine(covered, method);
      if (!lines.some((line) => line >= method.firstLine && line <= last)) continue;
      const complexity = method.complexity ?? rowOf(rows, file.path, method)?.complexity;
      if (complexity === undefined) {
        unmeasured += 1;
        continue;
      }
      entries.push({ path: file.path, method: method.name, firstLine: method.firstLine, complexity, coverage: method.lineCoverage, crap: crap(complexity, method.lineCoverage) });
    }
  }
  return { entries: entries.sort((left, right) => right.crap - left.crap), unmeasured };
}
