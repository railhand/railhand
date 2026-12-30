import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModuleLogger } from '@railhand/core-api';
import { errorMessage, OrchError } from '@railhand/core-api';
import { isDir, renameWithRetry } from '../platform/files.ts';
import { localGitEnv, safeGit } from '../platform/safe-git.ts';
import { originUrlOf, wrongBranch } from './checkout-state.ts';
import { workPaths } from './layout.ts';

/** Removes user and password from an `http` or `https` URL. Other forms (scp style, local paths) stay as they are. */
export function stripCredentials(url: string): string {
  if (!/^https?:\/\//i.test(url)) return url;
  try {
    const parsed = new URL(url);
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return url;
  }
}

/**
 * The settings that every clone for an agent gets in its own config (AC-803.11). The agent runs `git` with the system config,
 * and Git for Windows sets `core.autocrlf=true` there, so it could write CRLF into the files that the orchestrator commits.
 */
export const CLONE_CONFIG: readonly string[] = ['--config', 'core.autocrlf=false', '--config', 'core.longpaths=true'];

/** Options of `createCheckout`. */
export interface CreateCheckoutOptions {
  workDir: string;
  /** The folder of all checkouts (AC-803.7). Default `<workDir>/checkouts`. */
  checkoutsDir?: string;
  subTaskKey: string;
  /** What to clone from. The engine always gives the clone URL of the code host (AC-803.2), the helper accepts any source. */
  sourceUrl: string;
  /** The real remote URL. `origin` is set to it after the clone. Default: `sourceUrl`. */
  remoteUrl?: string;
  /** The branch to check out first (the default branch). Without it `git` uses the `HEAD` of the source. */
  baseBranch?: string;
  /** A new branch to make from the base branch. */
  branch?: string;
  /** True for a checkout whose head is moved off its branch, as for a review request. An existing one is then not checked for its branch. */
  detached?: boolean;
  /** Variables for `git`, for example from `CodeHost.gitAuthEnv`. */
  env?: Record<string, string>;
}

/** The result of `createCheckout`. */
export interface CheckoutResult {
  dir: string;
  /** False when a valid checkout was there already. */
  created: boolean;
}

/**
 * An existing checkout is used again only when it is the one that was asked for. The root can hold the checkout of a story of another
 * work folder with the same sub-task key. Such a folder is never deleted or changed: a person decides (AC-803.7).
 */
async function assertSameCheckout(dir: string, options: CreateCheckoutOptions): Promise<void> {
  const expected = stripCredentials(options.remoteUrl ?? options.sourceUrl);
  const origin = await originUrlOf(dir, options.env);
  const branch = options.detached === true ? undefined : (options.branch ?? options.baseBranch);
  const reason =
    origin === expected
      ? branch === undefined ? undefined : await wrongBranch(dir, branch, options.env)
      : `The checkout is of another repository (origin ${stripCredentials(origin) || 'none'}, expected ${expected})`;
  if (reason === undefined) return;
  throw new OrchError('permanent', `The folder ${dir} cannot be used. ${reason}. Railhand does not delete it. Move or remove the folder, then resume.`, { system: 'work' });
}

/** A new temp folder name next to the checkouts, for a clone that is made or a checkout that is deleted. */
function tempFolderOf(checkoutsDir: string, subTaskKey: string): string {
  return join(checkoutsDir, `.${subTaskKey}.${randomBytes(4).toString('hex')}.tmp`);
}

/**
 * Removes the temp folders of a sub-task that a killed run left: a half made clone, or a checkout that was being deleted. One part
 * has one unit at a time, so no run uses them now. A folder that cannot be removed is left for a later call.
 */
async function removeLeftovers(checkoutsDir: string, subTaskKey: string): Promise<void> {
  const prefix = `.${subTaskKey}.`;
  const names = await readdir(checkoutsDir).catch(() => [] as string[]);
  for (const name of names.filter((entry) => entry.startsWith(prefix) && /^[0-9a-f]{8}\.tmp$/.test(entry.slice(prefix.length)))) {
    await rm(join(checkoutsDir, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  }
}

/**
 * Makes a full clone (not a worktree) in `<checkouts folder>/<sub-task key>/` (AC-803.2, AC-803.7).
 * The clone is made in a temp folder and renamed, so a crash never leaves a half checkout under the final name.
 * An existing checkout with a `.git` folder is kept when it has the same `origin` and branch, else the call fails. A folder without
 * `.git` is removed and cloned again.
 * `origin` is set to `remoteUrl` without credentials (AC-606.4).
 */
export async function createCheckout(options: CreateCheckoutOptions): Promise<CheckoutResult> {
  const paths = workPaths(options.workDir, options.checkoutsDir);
  const dir = paths.checkoutDir(options.subTaskKey);
  await removeLeftovers(paths.checkoutsDir, options.subTaskKey);
  if (await isDir(join(dir, '.git'))) {
    await assertSameCheckout(dir, options);
    return { dir, created: false };
  }
  await rm(dir, { recursive: true, force: true });
  await mkdir(paths.checkoutsDir, { recursive: true });
  const temp = tempFolderOf(paths.checkoutsDir, options.subTaskKey);
  const git = (args: string[], cwd?: string, network = false): Promise<string> => {
    const env = options.env === undefined ? undefined : network ? options.env : localGitEnv(options.env);
    return safeGit(args, { ...(cwd === undefined ? {} : { cwd }), ...(env === undefined ? {} : { env }) });
  };
  try {
    await git(['clone', ...CLONE_CONFIG, ...(options.baseBranch === undefined ? [] : ['--branch', options.baseBranch]), '--', options.sourceUrl, temp], undefined, true);
    await git(['remote', 'set-url', 'origin', stripCredentials(options.remoteUrl ?? options.sourceUrl)], temp);
    if (options.branch !== undefined) await git(['checkout', '-b', options.branch], temp);
    await renameWithRetry(temp, dir);
  } catch (error) {
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    throw error;
  }
  return { dir, created: true };
}

/** Options of `releaseCheckout`. */
export interface ReleaseCheckoutOptions {
  workDir: string;
  /** The folder of all checkouts (AC-803.7). Default `<workDir>/checkouts`. */
  checkoutsDir?: string;
  subTaskKey: string;
  /** The branch of the part. A checkout on another branch is kept. */
  branch?: string;
  logger: ModuleLogger;
  env?: Record<string, string>;
}

/** The result of `releaseCheckout`. */
export interface ReleaseResult {
  removed: boolean;
  reason?: string;
}

async function keepReason(dir: string, env?: Record<string, string>): Promise<string | undefined> {
  const local = env === undefined ? undefined : localGitEnv(env);
  const git = (args: string[]): Promise<string> => safeGit(args, { cwd: dir, ...(local === undefined ? {} : { env: local }) });
  try {
    if ((await git(['status', '--porcelain'])).trim() !== '') return 'The checkout has uncommitted or untracked changes';
    const ahead = (await git(['rev-list', '--count', 'HEAD', '--not', '--remotes=origin'])).trim();
    if (ahead !== '0') return `The branch has ${ahead} commit(s) that are not on the remote`;
    return undefined;
  } catch (error) {
    return `git could not check the checkout: ${errorMessage(error)}`;
  }
}

/**
 * Deletes the checkout of a part that reached `HUMAN_REVIEW`, or of a cancelled story (AC-803.3),
 * only when `git status` is clean and every commit of the branch is on the remote.
 * Otherwise it keeps the folder and logs a warning. A missing checkout is not an error.
 */
export async function releaseCheckout(options: ReleaseCheckoutOptions): Promise<ReleaseResult> {
  const paths = workPaths(options.workDir, options.checkoutsDir);
  const dir = paths.checkoutDir(options.subTaskKey);
  await removeLeftovers(paths.checkoutsDir, options.subTaskKey);
  if (!(await isDir(dir))) return { removed: false, reason: 'missing' };
  const reason = (options.branch === undefined ? undefined : await wrongBranch(dir, options.branch, options.env).catch(() => undefined)) ?? (await keepReason(dir, options.env));
  if (reason !== undefined) {
    options.logger.warn('Checkout kept', { subTaskKey: options.subTaskKey, dir, reason });
    return { removed: false, reason };
  }
  // The folder leaves its name first, so a kill during a long delete leaves no half checkout under that name.
  const gone = tempFolderOf(paths.checkoutsDir, options.subTaskKey);
  await renameWithRetry(dir, gone);
  await rm(gone, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  return { removed: true };
}
