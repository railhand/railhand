import { lstat, stat } from 'node:fs/promises';
import { posix } from 'node:path';
import { join } from 'node:path';
import { isRegularFileInside } from '../platform/regular-file.ts';
import type { KnowledgeStore } from './files.ts';
import type { KnowledgeContext, UnitCall } from './types.ts';

/** The most source files in the sample of the analysis (AC-503.1). */
export const MAX_SAMPLE_FILES = 30;
/** The most input files that are copied to the run directory. The inventory lists all of them. */
export const MAX_CONTEXT_INPUTS = 300;
/** Input files over this size are not copied. */
export const MAX_INPUT_BYTES = 200 * 1024;

type ContextFile = NonNullable<UnitCall['contextFiles']>[number];

/** Takes at most `limit` files and spreads them over the folders: one file of each folder in turn. */
export function pickSample(files: readonly string[], limit: number): string[] {
  const groups = new Map<string, string[]>();
  for (const file of [...files].sort()) {
    const folder = posix.dirname(file);
    groups.set(folder, [...(groups.get(folder) ?? []), file]);
  }
  const queues = [...groups.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, list]) => list);
  const picked: string[] = [];
  for (let round = 0; picked.length < limit; round += 1) {
    const before = picked.length;
    for (const queue of queues) {
      const file = queue[round];
      if (file !== undefined && picked.length < limit) picked.push(file);
    }
    if (picked.length === before) break;
  }
  return picked;
}

/** A regular file of the clone that is not too big. A symlink, a FIFO and a file outside the clone are refused (D-37). */
async function small(root: string, path: string): Promise<boolean> {
  if (!(await isRegularFileInside(root, path))) return false;
  return lstat(path).then((entry) => entry.size <= MAX_INPUT_BYTES, () => false);
}

/** `overrides.md` as a context file, when a person wrote it. */
export async function overridesContext(store: KnowledgeStore): Promise<ContextFile[]> {
  const present = await stat(store.path('overrides.md')).then((entry) => entry.isFile(), () => false);
  return present ? [{ name: 'overrides.md', from: store.path('overrides.md') }] : [];
}

/** The context files of `analyze-repository`: inventory, input files without lock files, a sample of source files, `overrides.md`. */
export async function analysisContext(ctx: KnowledgeContext, store: KnowledgeStore): Promise<ContextFile[]> {
  const files: ContextFile[] = [{ name: 'inventory.json', content: `${JSON.stringify(ctx.inventory, null, 2)}\n` }];
  const inputPaths = new Set(ctx.inventory.inputs.map((input) => input.path));
  const wanted = ctx.inventory.inputs.filter((input) => input.category !== 'lock').slice(0, MAX_CONTEXT_INPUTS);
  for (const input of wanted) {
    const from = join(ctx.sourceDir, input.path);
    if (await small(ctx.sourceDir, from)) files.push({ name: `inputs/${input.path}`, from });
  }
  const sources = ctx.files.filter((path) => !inputPaths.has(path) && /\.[A-Za-z0-9]+$/.test(path));
  for (const path of pickSample(sources, MAX_SAMPLE_FILES)) {
    const from = join(ctx.sourceDir, path);
    if (await small(ctx.sourceDir, from)) files.push({ name: `sample/${path}`, from });
  }
  return [...files, ...(await overridesContext(store))];
}
