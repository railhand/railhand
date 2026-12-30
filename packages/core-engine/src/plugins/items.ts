import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import type { Dirent, Stats } from 'node:fs';
import { join } from 'node:path';
import { splitFrontMatter } from '../prompts/front-matter.ts';

/** The kinds of items that a pack or a plugin gives. */
export type ItemKind = 'prompt' | 'role' | 'skill';

/** One prompt, role or skill file. */
export interface ItemSource {
  kind: ItemKind;
  id: string;
  /** The Markdown file (`SKILL.md` for a skill). */
  file: string;
  origin: 'override' | 'plugin' | 'pack';
  /** The package that gives the item. Not set for an override file. */
  packageName?: string;
}

/** `prompt:write-spec` and so on. */
export function itemKey(kind: ItemKind, id: string): string {
  return `${kind}:${id}`;
}

/** What a link points to, or `undefined` for a link to nothing or a link in a circle. */
function targetOf(path: string): Stats | undefined {
  try {
    return statSync(path);
  } catch {
    return undefined;
  }
}

/** The sorted names in a folder that `wanted` takes. With `followLinks` a link counts as what it points to, else it is left out. */
function namesIn(dir: string, followLinks: boolean, wanted: (name: string, kind: Dirent | Stats) => boolean): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => {
      const kind = followLinks && entry.isSymbolicLink() ? targetOf(join(dir, entry.name)) : entry;
      return kind !== undefined && wanted(entry.name, kind);
    })
    .map((entry) => entry.name)
    .sort();
}

/** Folders that start with `.` are left out. A Kubernetes ConfigMap mount has such folders, and they would give each file twice. */
function subFolders(dir: string, followLinks: boolean): string[] {
  return namesIn(dir, followLinks, (name, kind) => kind.isDirectory() && !name.startsWith('.'));
}

/** `root` and all folders below it. Each real folder is read once, so a link that points back ends the walk. */
function allFolders(root: string, followLinks: boolean): string[] {
  const seen = new Set<string>();
  const found: string[] = [];
  const visit = (dir: string): void => {
    const real = realpathSync(dir);
    if (seen.has(real)) return;
    seen.add(real);
    found.push(dir);
    for (const name of subFolders(dir, followLinks)) visit(join(dir, name));
  };
  if (existsSync(root)) visit(root);
  return found;
}

/** Finds `<dir>/<id>.md`, also in a folder of any depth below `dir` (prompts are in group folders, AC-603.1). */
export function findMarkdown(dir: string, id: string): string | undefined {
  return allFolders(dir, false)
    .map((folder) => join(folder, `${id}.md`))
    .find((file) => existsSync(file));
}

/** Finds the file of an item of a package folder, or `undefined`. */
export function findItemFile(packageDir: string, kind: ItemKind, id: string): string | undefined {
  if (kind === 'prompt') return findMarkdown(join(packageDir, 'prompts'), id);
  if (kind === 'role') return findMarkdown(join(packageDir, 'roles'), id);
  const file = join(packageDir, 'skills', id, 'SKILL.md');
  return existsSync(file) ? file : undefined;
}

/**
 * All IDs of one kind in a folder (the files of the selected pack, and the override folders). Prompts can be in folders of any
 * depth. `followLinks` is for the override folders, where a person can link a file or a folder, for example from dotfiles.
 */
export function listItems(root: string, kind: ItemKind, followLinks = false): { id: string; file: string }[] {
  if (kind === 'skill') {
    return subFolders(root, followLinks)
      .map((id) => ({ id, file: join(root, id, 'SKILL.md') }))
      .filter((item) => existsSync(item.file));
  }
  const folders = kind === 'prompt' ? allFolders(root, followLinks) : [root];
  return folders.flatMap((dir) => namesIn(dir, followLinks, (name, entry) => entry.isFile() && name.endsWith('.md')).map((name) => ({ id: name.slice(0, -3), file: join(dir, name) })));
}

/**
 * Reads a field of the YAML front matter of a Markdown file, with the same rules as the prompt store (also a BOM and spaces after
 * `---`). Returns `undefined` when there is none. Throws for bad YAML.
 */
export function frontMatterField(file: string, field: string): unknown {
  const { data, error } = splitFrontMatter(readFileSync(file, 'utf8'));
  if (error !== undefined) throw new Error(error);
  return (data as Record<string, unknown> | null | undefined)?.[field];
}
