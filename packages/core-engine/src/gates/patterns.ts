import { readFile } from 'node:fs/promises';
import { OrchError, errorMessage } from '@railhand/core-api';
import { parse } from 'yaml';
import { z } from 'zod';

const FILE_URL = new URL('./test-patterns.yaml', import.meta.url);

const PatternsFileSchema = z.strictObject({
  schemaVersion: z.literal(1),
  languages: z.array(z.strictObject({ id: z.string(), files: z.array(z.string()), cases: z.array(z.string()), comments: z.array(z.string()).default([]), skips: z.array(z.string()) })),
  dependencies: z.array(z.strictObject({ files: z.array(z.string()), added: z.array(z.string()) })),
  lockFiles: z.record(z.string(), z.string()),
});

/** The compiled patterns of `test-patterns.yaml`. */
export interface TestPatterns {
  languages: { id: string; files: string[]; cases: RegExp[]; comments: RegExp[]; skips: RegExp[] }[];
  dependencies: { files: string[]; added: RegExp[] }[];
  /** Lock file name to build file name. */
  lockFiles: Record<string, string>;
}

/** Compiles the text of a patterns file. It throws an `OrchError` of kind `permanent` for a bad file or a bad expression. */
export function parsePatterns(text: string): TestPatterns {
  const parsed = PatternsFileSchema.safeParse(parse(text));
  if (!parsed.success) throw new OrchError('permanent', `test-patterns.yaml is not valid: ${parsed.error.message}`, { system: 'gates' });
  try {
    const compile = (list: string[]): RegExp[] => list.map((source) => new RegExp(source));
    return {
      languages: parsed.data.languages.map((entry) => ({ id: entry.id, files: entry.files, cases: compile(entry.cases), comments: compile(entry.comments), skips: compile(entry.skips) })),
      dependencies: parsed.data.dependencies.map((entry) => ({ files: entry.files, added: compile(entry.added) })),
      lockFiles: parsed.data.lockFiles,
    };
  } catch (error) {
    throw new OrchError('permanent', `test-patterns.yaml has a bad regular expression: ${errorMessage(error)}`, { system: 'gates', cause: error });
  }
}

let cached: Promise<TestPatterns> | undefined;

/** Reads the patterns that ship with core-engine. The result is cached. */
export function loadPatterns(): Promise<TestPatterns> {
  cached ??= readFile(FILE_URL, 'utf8').then(parsePatterns, (error: unknown) => {
    cached = undefined;
    throw error;
  });
  return cached;
}
