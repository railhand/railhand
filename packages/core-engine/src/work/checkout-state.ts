import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localGitEnv, safeGit } from '../platform/safe-git.ts';

/** Reads the branch and the remote of a checkout that exists, without a change and without the network. */

function localGit(dir: string, env: Record<string, string> | undefined, args: string[]): Promise<string> {
  return safeGit(args, { cwd: dir, ...(env === undefined ? {} : { env: localGitEnv(env) }) });
}

/** The saved URL of `origin`, empty when there is none. `git config` gives it without the rewrites of `url.<base>.insteadOf`. */
export async function originUrlOf(dir: string, env?: Record<string, string>): Promise<string> {
  return (await localGit(dir, env, ['config', '--get', 'remote.origin.url']).catch(() => '')).trim();
}

/** The current branch, or the branch of an open rebase (git detaches the head then). `undefined` for any other detached head. */
export async function currentBranchOf(dir: string, env?: Record<string, string>): Promise<string | undefined> {
  const current = (await localGit(dir, env, ['branch', '--show-current'])).trim();
  if (current !== '') return current;
  for (const state of ['rebase-merge', 'rebase-apply']) {
    const head = await readFile(join(dir, '.git', state, 'head-name'), 'utf8').catch(() => '');
    if (head.startsWith('refs/heads/')) return head.trim().slice('refs/heads/'.length);
  }
  return undefined;
}

/** Why the checkout is not on `branch`, or `undefined` when it is. */
export async function wrongBranch(dir: string, branch: string, env?: Record<string, string>): Promise<string | undefined> {
  const current = await currentBranchOf(dir, env);
  if (current === branch) return undefined;
  return `The checkout is on ${current === undefined ? 'a detached HEAD' : `the branch ${current}`} and not on ${branch}`;
}
