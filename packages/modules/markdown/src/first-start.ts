import type { ModuleContext } from '@railhand/core-api';
import { access, constants, lstat, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { statOrUndefined, writeTextIfMissing } from './files.ts';
import type { Layout } from './layout.ts';

/** Reads one template file that ships with the module (`src/templates` or `dist/templates`). */
export async function readTemplate(name: string): Promise<string> {
  return readFile(new URL(`./templates/${name}`, import.meta.url), 'utf8');
}

const TEMPLATE_FILES = ['story.md', 'bug.md', 'review.md'] as const;

async function isLink(path: string): Promise<boolean> {
  return lstat(path).then((stats) => stats.isSymbolicLink(), () => false);
}

/**
 * Why the folder cannot be used, or `undefined`. It writes nothing, so `create` and `check` can call it, also in `doctor`
 * (AC-1101.2). A folder that does not exist yet is fine when the nearest folder above it is writable.
 */
export async function folderProblem(root: string): Promise<string | undefined> {
  let path = root;
  let info = await statOrUndefined(path);
  while (info === undefined && dirname(path) !== path) {
    // A link whose target is gone, for example on a drive that is not mounted. No folder can be made through it.
    if (await isLink(path)) return `The folder ${root} cannot be used: ${path} is a link to a place that does not exist`;
    path = dirname(path);
    info = await statOrUndefined(path);
  }
  if (info?.isDirectory() !== true) return `The folder ${root} cannot be used: ${path} is not a folder`;
  const exists = path === root;
  try {
    await access(path, exists ? constants.R_OK | constants.W_OK : constants.W_OK);
  } catch {
    return exists ? `The folder ${root} is not readable and writable` : `The folder ${root} cannot be made, because ${path} is not writable`;
  }
  return undefined;
}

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
