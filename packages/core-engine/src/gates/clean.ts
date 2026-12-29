import { lstat, realpath, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ErrorKind } from '@railhand/core-api';
import { safeGit } from '../platform/safe-git.ts';
import type { ToolContext } from './tools.ts';
import type { CheckResult, GateProfile } from './types.ts';

function insideCheckout(checkout: string, path: string): string | undefined {
  const full = resolve(checkout, path);
  const rel = relative(checkout, full);
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? undefined : full;
}

/** The folder as it is on disk: links are resolved and the letters are the stored ones. A name that does not exist stays as written. */
async function realFolder(folder: string): Promise<string> {
  const real = await realpath(folder).catch(() => undefined);
  if (real !== undefined) return real;
  const parent = dirname(folder);
  return parent === folder ? folder : join(await realFolder(parent), basename(folder));
}

/** The place on disk that a delete of `full` changes. A link as the last name is not followed, because the delete removes only the link. */
async function diskPath(full: string): Promise<string> {
  const isLink = await lstat(full).then((info) => info.isSymbolicLink(), () => false);
  return isLink ? join(await realFolder(dirname(full)), basename(full)) : realFolder(full);
}

/** Like `insideCheckout`, and the real folder of the path (links resolved) must be inside the real checkout too. A link in the checkout cannot lead out of it. */
export async function realInsideCheckout(checkout: string, path: string): Promise<string | undefined> {
  const full = insideCheckout(checkout, path);
  if (full === undefined) return undefined;
  const root = await realFolder(checkout);
  const folder = await realFolder(dirname(full));
  return folder === root || insideCheckout(root, folder) !== undefined ? full : undefined;
}

/**
 * True when the path, or a folder above it and below the checkout root, has its own `.git` file or folder. Such a place is a submodule
 * or another repository, and `ls-files` of the checkout does not list the files in it. A link as the last name is not followed,
 * because the delete removes only the link.
 */
async function inNestedRepository(root: string, rel: string): Promise<boolean> {
  let folder = root;
  for (const name of rel.split(sep)) {
    folder = join(folder, name);
    const isFolder = await lstat(folder).then((info) => info.isDirectory(), () => false);
    if (!isFolder) return false;
    if (await lstat(join(folder, '.git')).then(() => true, () => false)) return true;
  }
  return false;
}

/**
 * `protected` when the path is a git folder, is inside one, or has tracked files. `rel` is the real path below the checkout.
 * Tracked files are compared without case, because a disk can ignore the case of letters. `unknown` when `ls-files` failed.
 * Only a `free` path is deleted (fail closed).
 */
async function protectionOf(ctx: ToolContext, rel: string): Promise<'free' | 'protected' | 'unknown'> {
  const names = rel.split(sep);
  if (names.some((name) => name.toLowerCase() === '.git')) return 'protected';
  const tracked = await safeGit(['ls-files', '--', `:(literal,icase)${names.join('/')}`], { cwd: ctx.checkout }).catch(() => undefined);
  if (tracked === undefined) return 'unknown';
  return tracked.trim() === '' ? 'free' : 'protected';
}

interface CleanPath {
  field: 'coverageReport' | 'testResults';
  path: string;
}

function cleanPaths(profile: GateProfile): CleanPath[] {
  const paths: CleanPath[] = [];
  if (profile.coverageReport !== undefined) paths.push({ field: 'coverageReport', path: profile.coverageReport });
  for (const path of profile.testResults ?? []) paths.push({ field: 'testResults', path });
  return paths;
}

/** True when the path is the checkout root itself, also through a link. The root is never deleted. */
async function isCheckoutRoot(checkout: string, path: string): Promise<boolean> {
  if (resolve(checkout, path) === resolve(checkout)) return true;
  const root = await realpath(checkout).catch(() => undefined);
  return root !== undefined && (await realpath(resolve(checkout, path)).catch(() => undefined)) === root;
}

/**
 * Why a path was not deleted. A wrong path in the profile is `permanent`, because a new try gives the same answer.
 * A failure of `git` is `transient` (AC-401.3).
 */
export interface CleanError {
  check: CheckResult;
  errorKind: ErrorKind;
}

function refused(reason: string, errorKind: ErrorKind = 'permanent'): CleanError {
  return { check: { id: 'clean', status: 'ERROR', reason }, errorKind };
}

/** Deletes one profile path, or gives the reason why it is not deleted. What is checked is the real path, and that same path is deleted. */
async function cleanOne(ctx: ToolContext, { field, path }: CleanPath): Promise<CleanError | undefined> {
  if (path.trim() === '') return refused(`the profile field ${field} is blank. Set a path inside the checkout or remove the field`);
  if (await isCheckoutRoot(ctx.checkout, path)) return refused(`the profile ${field} path ${path} is the checkout root, so it is not deleted`);
  const outside = refused(`the profile ${field} path ${path} is outside the checkout`);
  const full = insideCheckout(ctx.checkout, path);
  if (full === undefined) return outside;
  const target = await diskPath(full);
  const root = await realFolder(ctx.checkout);
  if (insideCheckout(root, target) === undefined) return outside;
  const rel = relative(root, target);
  if (await inNestedRepository(root, rel)) return refused(`the profile ${field} path ${path} is in a submodule or another git repository, so it is not deleted`);
  const protection = await protectionOf(ctx, rel);
  if (protection === 'unknown') return refused(`git could not list the tracked files, so the profile ${field} path ${path} is not deleted`, 'transient');
  if (protection === 'protected') return refused(`the profile ${field} path ${path} is the git folder or has tracked files, so it is not deleted`);
  await rm(target, { recursive: true, force: true });
  return undefined;
}

/**
 * Deletes the coverage report file and the test result folders of the profile before the run (AC-404.1).
 * A blank path, the checkout root, a path outside the checkout, a git folder, a path with tracked files or a path in a submodule
 * or another repository is an error.
 */
export async function cleanBefore(ctx: ToolContext): Promise<CleanError | undefined> {
  for (const entry of cleanPaths(ctx.profile)) {
    const error = await cleanOne(ctx, entry);
    if (error !== undefined) return error;
  }
  return undefined;
}
