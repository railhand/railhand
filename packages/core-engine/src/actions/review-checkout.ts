import { createCheckout } from '../work/checkouts.ts';
import { checkoutsOf } from './checkout-folder.ts';
import { localGitEnv, safeGit } from '../platform/safe-git.ts';

/** The sub-task key that names the checkout of a review request. */
export function reviewCheckoutKey(storyKey: string): string {
  return `${storyKey}-pr`;
}

/** What `checkoutPullRequest` needs. */
export interface PullRequestCheckout {
  workDir: string;
  checkoutsDir?: string;
  storyKey: string;
  /** The clone URL of the code host (AC-803.2). `origin` stays this URL. */
  cloneUrl: string;
  defaultBranch: string;
  baseBranch: string;
  number: number;
  env: Record<string, string>;
}

/**
 * Makes the checkout of a review request and puts the head of the pull request in it (AC-320.3).
 * It fetches `pull/<n>/head` and the base branch, and checks out the head without a branch name.
 * An old checkout is cleaned first, so a second review of the same pull request sees the new head. The code is never built or run.
 */
export async function checkoutPullRequest(options: PullRequestCheckout): Promise<string> {
  const { dir } = await createCheckout({
    workDir: options.workDir,
    ...checkoutsOf(options),
    subTaskKey: reviewCheckoutKey(options.storyKey),
    sourceUrl: options.cloneUrl,
    baseBranch: options.defaultBranch,
    // A checkout of an earlier try has the head of the pull request without a branch.
    detached: true,
    env: options.env,
  });
  const local = localGitEnv(options.env);
  const git = (args: string[], network = false): Promise<string> => safeGit(args, { cwd: dir, env: network ? options.env : local, timeoutMs: 300_000 });
  await git(['reset', '--hard']);
  await git(['clean', '-fd']);
  await git(['fetch', 'origin', `+refs/pull/${String(options.number)}/head:refs/remotes/origin/pr/${String(options.number)}`], true);
  await git(['fetch', 'origin', `+refs/heads/${options.baseBranch}:refs/remotes/origin/${options.baseBranch}`], true);
  await git(['checkout', '--detach', `refs/remotes/origin/pr/${String(options.number)}`]);
  return dir;
}
