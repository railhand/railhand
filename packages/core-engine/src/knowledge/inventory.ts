import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { z } from 'zod';
import { globMatch } from '../gates/glob.ts';
import { INPUT_CATEGORIES } from './known-files.ts';
import type { KnownFiles } from './known-files.ts';
import type { InputFile, Inventory } from './types.ts';

/** The category of a path, or `undefined` for a file that is not an input (AC-502.1). */
export function matchCategory(path: string, patterns: KnownFiles): string | undefined {
  const name = posix.basename(path);
  for (const category of INPUT_CATEGORIES) {
    for (const pattern of patterns.categories[category] ?? []) {
      const target = pattern.includes('/') ? path : name;
      if (globMatch(pattern, target)) return category;
    }
  }
  return undefined;
}

function extensionOf(path: string): string {
  const ext = posix.extname(path);
  return ext === '' ? '(none)' : ext.slice(1).toLowerCase();
}

/**
 * Builds the inventory (AC-502.2): the count of files per extension and the SHA-256 of each input file.
 * A file that cannot be read is not an input of this run.
 */
export async function buildInventory(
  files: string[],
  readFile: (path: string) => Promise<Buffer>,
  patterns: KnownFiles,
  sourceCommit = '',
): Promise<Inventory> {
  const extensions: Record<string, number> = {};
  const inputs: InputFile[] = [];
  for (const path of [...files].sort()) {
    const ext = extensionOf(path);
    extensions[ext] = (extensions[ext] ?? 0) + 1;
    const category = matchCategory(path, patterns);
    if (category === undefined) continue;
    try {
      inputs.push({ path, category, sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
    } catch {
      continue;
    }
  }
  return { schemaVersion: 1, sourceCommit, extensions, inputs };
}

/** The input files of some categories, sorted by path. */
export function inputsOf(inventory: Inventory, categories: readonly string[]): InputFile[] {
  return inventory.inputs.filter((input) => categories.includes(input.category));
}

/** The SHA-256 over the paths and hashes of the input files of some categories (AC-506.2). */
export function inputsHashOf(inventory: Inventory, categories: readonly string[]): string {
  const hash = createHash('sha256');
  for (const input of inputsOf(inventory, categories)) hash.update(`${input.path}\0${input.sha256}\n`);
  return hash.digest('hex');
}

const InventoryFile = z.object({
  schemaVersion: z.literal(1),
  sourceCommit: z.string(),
  extensions: z.record(z.string(), z.number()),
  inputs: z.array(z.object({ path: z.string(), category: z.string(), sha256: z.string() })),
});

/** Reads `inventory.json` of a knowledge folder. A missing or broken file gives `undefined`. */
export async function readInventory(dir: string): Promise<Inventory | undefined> {
  try {
    const parsed = InventoryFile.safeParse(JSON.parse(await readFile(join(dir, 'inventory.json'), 'utf8')));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

