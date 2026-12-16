import { readdir, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { OrchError } from '@railhand/core-api';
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

async function listEntries(dir: string): Promise<Set<string>> {
  const found = new Set<string>();
  const items = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const item of items) {
    const path = join(item.parentPath, item.name);
    found.add(relative(dir, path).replaceAll('\\', '/'));
  }
  return found;
}

/**
 * Takes the state before a read-only or web-research run (D-31).
 * A checkout that has changes now is refused, because the guard would have to revert work of the story.
 */
export async function snapshotRun(runDir: string, checkout: string | undefined): Promise<RunSnapshot> {
  const entries = await listEntries(runDir);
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
  await safeGit(['clean', '-fd'], { cwd: checkout });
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
  const violations: string[] = [];
  const now = await listEntries(runDir);
  const added = [...now].filter((entry) => !snapshot.entries.has(entry)).sort();
  for (const entry of added) {
    if (allowed(entry)) continue;
    violations.push(`New file in the run directory: ${entry}`);
    await rm(join(runDir, entry), { recursive: true, force: true });
  }
  return violations;
}

/**
 * The read-only guard (AC-606.6, D-31). Call it after each `read-only` or `web-research` run.
 * It finds changes in the checkout and new files in the run directory (only `result.json` and logs are allowed).
 * It reverts the checkout (reset to the old commit, `git clean -fd`) and deletes the new files.
 * The caller fails the run with kind `agent` when `ok` is false.
 */
export async function checkReadOnly(snapshot: RunSnapshot, runDir: string, checkout: string | undefined, options: GuardOptions = {}): Promise<GuardReport> {
  const allowed = options.allowedNewFile ?? ((name: string): boolean => DEFAULT_ALLOWED_NEW_FILES.test(name));
  const violations: string[] = [];
  if (checkout !== undefined && snapshot.git !== undefined) violations.push(...(await checkCheckout(checkout, snapshot.git)));
  violations.push(...(await checkRunDir(runDir, snapshot, allowed)));
  return { ok: violations.length === 0, violations };
}
