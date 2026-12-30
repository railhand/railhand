import { lstat, readdir, rm } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { join } from 'node:path';
import { errorCode, errorMessage, OrchError } from '@railhand/core-api';
import { safeGit } from '../platform/safe-git.ts';

/** The files that a read-only run may add to its run directory: the result, logs, the settings file of an agent module and the folder `pi-agent/` (AC-608.7). */
export const DEFAULT_ALLOWED_NEW_FILES = /^(result\.json|claude-settings\.json|pi-agent(\/.*)?|[^/]+\.(log|jsonl))$/;

/** The state of a run before the agent starts. */
export interface RunSnapshot {
  /** Every file and folder of the run directory, with `/` separators. */
  entries: Set<string>;
  git?: { head: string; branch: string };
}

/** What the guard found. */
export interface GuardReport {
  ok: boolean;
  /** One text per problem. */
  violations: string[];
}

/** Options of `checkReadOnly`. */
export interface GuardOptions {
  /** Tells which new files of the run directory are fine. Default `DEFAULT_ALLOWED_NEW_FILES`. */
  allowedNewFile?: (relativePath: string) => boolean;
}

/** The files and folders of a run directory, and the folders that could not be read (`.` is the run directory). */
interface Listing {
  entries: Set<string>;
  unreadable: string[];
}

/** The content of one folder. A folder that is gone is empty, any other error goes into `unreadable`. */
async function readFolder(dir: string, name: string, listing: Listing): Promise<Dirent[]> {
  try {
    const path = join(dir, name);
    // `readdir` follows a link, so a run directory that is a link now is not read.
    if (name === '.' && !(await lstat(path)).isDirectory()) throw new Error('not a folder');
    return await readdir(path, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') listing.unreadable.push(name);
    return [];
  }
}

/** Lists everything below `dir`. It goes only into real folders and never follows a link, so it never leaves `dir`. */
async function listEntries(dir: string, name = '.', listing: Listing = { entries: new Set(), unreadable: [] }): Promise<Listing> {
  for (const item of await readFolder(dir, name, listing)) {
    const path = name === '.' ? item.name : `${name}/${item.name}`;
    listing.entries.add(path);
    if (item.isDirectory()) await listEntries(dir, path, listing);
  }
  return listing;
}

/**
 * Takes the state before a read-only or web-research run (D-31).
 * A checkout that has changes now is refused, because the guard would have to revert work of the story.
 */
export async function snapshotRun(runDir: string, checkout: string | undefined): Promise<RunSnapshot> {
  const { entries, unreadable } = await listEntries(runDir);
  if (unreadable.length > 0) throw new OrchError('permanent', `The run directory cannot be read: ${runDir} (${unreadable.join(', ')})`, { system: 'guard' });
  if (checkout === undefined) return { entries };
  const dirty = (await safeGit(['status', '--porcelain'], { cwd: checkout })).trim();
  if (dirty !== '') {
    throw new OrchError('permanent', `The checkout has uncommitted changes, so a read-only run cannot start: ${checkout}`, { system: 'guard' });
  }
  const head = (await safeGit(['rev-parse', 'HEAD'], { cwd: checkout })).trim();
  const branch = (await safeGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: checkout })).trim();
  return { entries, git: { head, branch } };
}

async function revertCheckout(checkout: string, before: { head: string; branch: string }): Promise<void> {
  const branch = (await safeGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: checkout })).trim();
  if (before.branch !== 'HEAD' && branch !== before.branch) await safeGit(['checkout', '-f', before.branch], { cwd: checkout });
  await safeGit(['reset', '--hard', before.head], { cwd: checkout });
  // The second `f` also removes a folder that is a git repository of its own.
  await safeGit(['clean', '-ffd'], { cwd: checkout });
}

async function checkCheckout(checkout: string, before: { head: string; branch: string }): Promise<string[]> {
  const violations: string[] = [];
  const head = (await safeGit(['rev-parse', 'HEAD'], { cwd: checkout })).trim();
  const branch = (await safeGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: checkout })).trim();
  if (head !== before.head) violations.push(`The checkout has a new commit or another HEAD (${head.slice(0, 12)} instead of ${before.head.slice(0, 12)})`);
  if (branch !== before.branch) violations.push(`The checkout is on branch ${branch} instead of ${before.branch}`);
  const status = (await safeGit(['status', '--porcelain'], { cwd: checkout })).split('\n').filter((line) => line.trim() !== '');
  for (const line of status) violations.push(`Changed in the checkout: ${line.slice(3)}`);
  if (violations.length > 0) await revertCheckout(checkout, before);
  return violations;
}

async function checkRunDir(runDir: string, snapshot: RunSnapshot, allowed: (name: string) => boolean): Promise<string[]> {
  const now = await listEntries(runDir);
  const violations = now.unreadable.map((name) => `The run directory cannot be read, so it was not checked: ${name}`);
  const added = [...now.entries].filter((entry) => !snapshot.entries.has(entry)).sort();
  for (const entry of added) {
    if (allowed(entry)) continue;
    violations.push(`New file in the run directory: ${entry}`);
    // `rm` removes a link and never its target.
    await rm(join(runDir, entry), { recursive: true, force: true }).catch((error: unknown) => {
      violations.push(`The new file could not be removed: ${errorMessage(error)}`);
    });
  }
  return violations;
}

/**
 * The read-only guard (AC-606.6, D-31). Call it after each `read-only` or `web-research` run.
 * It finds changes in the checkout and new files in the run directory (only `result.json` and logs are allowed).
 * It reverts the checkout (reset to the old commit, `git clean -ffd`) and deletes the new files.
 * The caller fails the run with kind `agent` when `ok` is false.
 */
export async function checkReadOnly(snapshot: RunSnapshot, runDir: string, checkout: string | undefined, options: GuardOptions = {}): Promise<GuardReport> {
  const allowed = options.allowedNewFile ?? ((name: string): boolean => DEFAULT_ALLOWED_NEW_FILES.test(name));
  const violations: string[] = [];
  if (checkout !== undefined && snapshot.git !== undefined) violations.push(...(await checkCheckout(checkout, snapshot.git)));
  violations.push(...(await checkRunDir(runDir, snapshot, allowed)));
  return { ok: violations.length === 0, violations };
}
