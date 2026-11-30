import { z } from 'zod';

const Line = z.number().int().min(1);

/** Coverage of one method. */
export const MethodCoverageSchema = z.strictObject({
  name: z.string(),
  firstLine: Line,
  lastLine: Line,
  /** From 0 to 1. */
  lineCoverage: z.number().min(0).max(1),
  complexity: z.number().int().min(0).optional(),
});
export type MethodCoverage = z.infer<typeof MethodCoverageSchema>;

/** Coverage of one source file. */
export const FileCoverageSchema = z.strictObject({
  /** The path as in the report, with `/` separators, for example `com/example/Foo.kt`. */
  path: z.string(),
  coveredLines: z.array(Line),
  missedLines: z.array(Line),
  methods: z.array(MethodCoverageSchema),
});
export type FileCoverage = z.infer<typeof FileCoverageSchema>;

/** The normalized coverage report. The engine maps `path` to a repository file by the longest path suffix match. */
export const CoverageModelSchema = z.strictObject({
  files: z.array(FileCoverageSchema),
});
export type CoverageModel = z.infer<typeof CoverageModelSchema>;

/** Reads one coverage report format into the `CoverageModel`. */
export interface CoverageReader {
  /** The format name, for example `jacoco`. */
  readonly format: string;
  read(reportPath: string): Promise<CoverageModel>;
}
