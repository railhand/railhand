import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { z } from 'zod';

/** The categories of input files, in the order in which a file is tested. */
export const INPUT_CATEGORIES = ['ai', 'build', 'dependency', 'lock', 'wrapper', 'tool', 'ci', 'markdown'] as const;
export type InputCategory = (typeof INPUT_CATEGORIES)[number];

const KnownFilesSchema = z.strictObject({
  schemaVersion: z.literal(1),
  categories: z.strictObject(Object.fromEntries(INPUT_CATEGORIES.map((name) => [name, z.array(z.string().min(1)).optional()]))),
});

/** The patterns of the input files by category. */
export interface KnownFiles {
  categories: Partial<Record<InputCategory, string[]>>;
}

/** Reads the text of a `known-files` YAML file. A wrong key or version is an error that names the problem. */
export function parseKnownFiles(text: string): KnownFiles {
  const parsed = KnownFilesSchema.parse(parse(text));
  const categories: KnownFiles['categories'] = {};
  for (const name of INPUT_CATEGORIES) {
    const patterns = parsed.categories[name];
    if (patterns !== undefined) categories[name] = patterns;
  }
  return { categories };
}

/** Adds the patterns of `extra` after the patterns of `base` (AC-502.3). */
export function mergeKnownFiles(base: KnownFiles, extra: KnownFiles): KnownFiles {
  const categories: KnownFiles['categories'] = {};
  for (const name of INPUT_CATEGORIES) {
    const patterns = [...(base.categories[name] ?? []), ...(extra.categories[name] ?? [])];
    if (patterns.length > 0) categories[name] = patterns;
  }
  return { categories };
}

/** Loads the shipped `known-files.yaml` and, when `extraFile` is given, the patterns of that file too. */
export async function loadKnownFiles(extraFile?: string): Promise<KnownFiles> {
  const shipped = parseKnownFiles(await readFile(new URL('./known-files.yaml', import.meta.url), 'utf8'));
  if (extraFile === undefined) return shipped;
  return mergeKnownFiles(shipped, parseKnownFiles(await readFile(extraFile, 'utf8')));
}
