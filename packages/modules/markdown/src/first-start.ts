import type { ModuleContext } from '@railhand/core-api';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { statOrUndefined, writeTextIfMissing } from './files.ts';
import type { Layout } from './layout.ts';

/** Reads one template file that ships with the module (`src/templates` or `dist/templates`). */
export async function readTemplate(name: string): Promise<string> {
  return readFile(new URL(`./templates/${name}`, import.meta.url), 'utf8');
}

const TEMPLATE_FILES = ['story.md', 'bug.md', 'review.md'] as const;

/**
 * Makes the Markdown folder ready (AC-1101.1).
 * WHEN the folder has no README.md it writes README.md and the templates, and it never overwrites a file.
 * The folders `inbox`, `stories` and `archive` are always made, because an empty folder holds no data.
 */
export async function ensureLayout(ctx: ModuleContext, layout: Layout): Promise<boolean> {
  await mkdir(layout.root, { recursive: true });
  for (const dir of [layout.inbox, layout.stories, layout.archive]) await mkdir(dir, { recursive: true });
  if ((await statOrUndefined(layout.readme)) !== undefined) return false;
  await writeTextIfMissing(ctx, layout.readme, await readTemplate('dir-readme.md'));
  for (const name of TEMPLATE_FILES) {
    await writeTextIfMissing(ctx, join(layout.templates, name), await readTemplate(name));
  }
  return true;
}
