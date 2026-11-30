import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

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

function subFolders(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function markdownIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name)
    .sort();
}

/** Finds `<dir>/<id>.md` or `<dir>/<group>/<id>.md` (prompts are in group folders). */
export function findMarkdown(dir: string, id: string): string | undefined {
  const direct = join(dir, `${id}.md`);
  if (existsSync(direct)) return direct;
  for (const group of subFolders(dir)) {
    const nested = join(dir, group, `${id}.md`);
    if (existsSync(nested)) return nested;
  }
  return undefined;
}

/** Finds the file of an item of a package folder, or `undefined`. */
export function findItemFile(packageDir: string, kind: ItemKind, id: string): string | undefined {
  if (kind === 'prompt') return findMarkdown(join(packageDir, 'prompts'), id);
  if (kind === 'role') return findMarkdown(join(packageDir, 'roles'), id);
  const file = join(packageDir, 'skills', id, 'SKILL.md');
  return existsSync(file) ? file : undefined;
}

/** All IDs of one kind in a folder (the files of the selected pack, and the override folders). */
export function listItems(root: string, kind: ItemKind): { id: string; file: string }[] {
  const items: { id: string; file: string }[] = [];
  const add = (dir: string): void => {
    for (const name of markdownIn(dir)) items.push({ id: name.slice(0, -3), file: join(dir, name) });
  };
  if (kind === 'skill') {
    for (const name of subFolders(root)) {
      const file = join(root, name, 'SKILL.md');
      if (existsSync(file)) items.push({ id: name, file });
    }
    return items;
  }
  add(root);
  if (kind === 'prompt') for (const group of subFolders(root)) add(join(root, group));
  return items;
}

/** Reads a field of the YAML front matter of a Markdown file. Returns `undefined` when there is none. Throws for bad YAML. */
export function frontMatterField(file: string, field: string): unknown {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, 'utf8'));
  if (match?.[1] === undefined) return undefined;
  return (parse(match[1]) as Record<string, unknown> | null)?.[field];
}
