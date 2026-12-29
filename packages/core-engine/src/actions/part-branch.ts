import { OrchError } from '@railhand/core-api';
import { readDelivery, saveDelivery } from './delivery.ts';
import { abortRebase, commitsOnlyIn, fastForward, fetchOrigin, remoteBranchSha } from './git.ts';
import type { GitContext } from './git.ts';

/**
 * The branch of a part can get commits of other people, for example a commit suggestion or a manual fix in the pull request.
 * Railhand never removes a commit that it did not create (AC-316.7).
 */

/** The error for a branch that Railhand cannot bring together on its own. The person decides what stays. */
export function foreignCommitsError(branch: string, dir: string, cause?: unknown): OrchError {
  const message = `The branch ${branch} on the remote has commits that the checkout ${dir} does not have, and Railhand does not remove a commit that it did not create. In that folder run "git fetch origin", then keep both with "git pull --rebase origin ${branch}" or drop the local commits with "git reset --hard origin/${branch}". Then resume the part.`;
  return new OrchError('permanent', message, { system: 'git', ...(cause === undefined ? {} : { cause }) });
}

/**
 * Fetches the part branch and brings the checkout up to it, before agent work and before a rebase. A branch that is only behind is
 * fast forwarded. A branch with its own commits and new commits on the remote stops with `foreignCommitsError`, except when the
 * remote head is still the one that Railhand knows: then the difference is a rebase of Railhand that is not pushed yet.
 * The head of the remote is saved as `headSha`, and the next force push expects exactly that commit.
 */
export async function takeRemoteCommits(git: GitContext, branch: string, subTaskDir: string): Promise<void> {
  await fetchOrigin(git);
  const remote = await remoteBranchSha(git, branch);
  if (remote === undefined) return;
  const known = (await readDelivery(subTaskDir)).headSha;
  const local = `refs/heads/${branch}`;
  if ((await commitsOnlyIn(git, remote, local)) > 0) {
    if ((await commitsOnlyIn(git, local, remote)) === 0) {
      await abortRebase(git);
      await fastForward(git, remote);
    } else if (remote !== known) throw foreignCommitsError(branch, git.cwd);
  }
  if (remote !== known) await saveDelivery(subTaskDir, (old) => ({ ...old, headSha: remote }));
}
