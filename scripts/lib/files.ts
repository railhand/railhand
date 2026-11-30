import { access, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runCapture } from './run.ts';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', 'build']);

/** True when the path exists. */
export async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function walk(root: string, rel: string, out: string[]): Promise<void> {
  const entries = await readdir(join(root, rel), { withFileTypes: true });
  for (const entry of entries) {
    const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) await walk(root, next, out);
    } else if (entry.isFile()) {
      out.push(next);
    }
  }
}

async function gitFiles(root: string): Promise<string[] | undefined> {
  const result = await runCapture('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], root);
  if (result.code !== 0) return undefined;
  const names = result.stdout.toString('utf8').split('\0').filter((name) => name !== '');
  const present: string[] = [];
  for (const name of names) {
    if (await exists(join(root, name))) present.push(name);
  }
  return present;
}

/**
 * Lists the files of the repository as relative paths with `/` separators, sorted.
 * Inside a git checkout it uses `git ls-files` (tracked and new files, without ignored ones).
 * Otherwise it walks the folder and skips `node_modules`, `dist`, `coverage`, `build` and `.git`.
 */
export async function listRepoFiles(root: string): Promise<string[]> {
  let files: string[] | undefined;
  if (await exists(join(root, '.git'))) files = await gitFiles(root);
  if (files === undefined) {
    files = [];
    await walk(root, '', files);
  }
  return [...new Set(files)].sort();
}

/** Reads and parses a JSON file. */
export async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}

/** Reads a JSON file that must hold an object. Returns an empty object for other values. */
export async function readJsonObject(path: string): Promise<Record<string, unknown>> {
  const value = await readJson(path);
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

async function expandPattern(root: string, pattern: string): Promise<string[]> {
  if (!pattern.endsWith('/*')) {
    return (await exists(join(root, pattern, 'package.json'))) ? [pattern] : [];
  }
  const base = pattern.slice(0, -2);
  if (!(await exists(join(root, base)))) return [];
  const found: string[] = [];
  for (const entry of await readdir(join(root, base), { withFileTypes: true })) {
    const dir = `${base}/${entry.name}`;
    if (entry.isDirectory() && (await exists(join(root, dir, 'package.json')))) found.push(dir);
  }
  return found;
}

/** The `workspaces` list of the root `package.json`, in the written order. Another value gives an empty list. */
export async function readWorkspacePatterns(root: string): Promise<string[]> {
  const { workspaces } = await readJsonObject(join(root, 'package.json'));
  return Array.isArray(workspaces) && workspaces.every((entry) => typeof entry === 'string') ? workspaces : [];
}

/**
 * Returns the workspace folders of the root `package.json` as relative paths, sorted.
 * Supports plain folders and patterns that end with `/*`.
 */
export async function readWorkspaceDirs(root: string): Promise<string[]> {
  const patterns = await readWorkspacePatterns(root);
  const dirs: string[] = [];
  for (const pattern of patterns) dirs.push(...(await expandPattern(root, pattern)));
  return [...new Set(dirs)].sort();
}
