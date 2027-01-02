import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { localGitEnv, safeGit } from './safe-git.ts';

/**
 * A push with a token goes from a bare repository that the engine makes for this one push (AC-606.9, D-141). That repository has
 * no config, no hook and no ref of the checkout, which an agent could write. It reads the commits of the checkout through
 * `objects/info/alternates`, so no history is copied, and only the ID of one commit comes from the checkout.
 */

/** Where a push goes, and the folder of the repository of the engine. */
export interface PushTarget {
  /** The remote URL of the code host, without credentials. The `origin` of the checkout is not used. */
  url: string;
  /** A folder outside the checkout. It is removed before and after the push. */
  repositoryDir: string;
}

/** One push of a branch. */
export interface OwnPush {
  checkout: string;
  target: PushTarget;
  branch: string;
  /** The `--force-with-lease` option, or nothing. */
  lease: string[];
  /** The variables with the token, from `CodeHost.gitAuthEnv`. */
  env: Record<string, string>;
  timeoutMs: number;
}

const remove = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

/** Makes an empty bare repository that reads the objects of the checkout. */
async function makeRepository(push: OwnPush, repositoryDir: string, commit: string): Promise<void> {
  // A folder of a killed push can be there, and an agent could have written into it.
  await remove(repositoryDir);
  await mkdir(dirname(repositoryDir), { recursive: true });
  const format = commit.length === 64 ? 'sha256' : 'sha1';
  await safeGit(['init', '--bare', '--quiet', '--template=', `--object-format=${format}`, '--', repositoryDir], { cwd: dirname(repositoryDir), env: localGitEnv(push.env) });
  // Git reads a relative path in this file from the `objects` folder, so the path is absolute. Git reads `/` on every system.
  await writeFile(join(repositoryDir, 'objects', 'info', 'alternates'), `${resolve(push.checkout, '.git', 'objects').replaceAll('\\', '/')}\n`);
}

/** Pushes the branch of the checkout to the target. Returns the commit that was pushed. */
export async function pushFromOwnRepository(push: OwnPush): Promise<string> {
  const { url } = push.target;
  const repositoryDir = resolve(push.target.repositoryDir);
  const commit = (await safeGit(['rev-parse', '--verify', `refs/heads/${push.branch}^{commit}`], { cwd: push.checkout, env: localGitEnv(push.env) })).trim();
  try {
    await makeRepository(push, repositoryDir, commit);
    // `GIT_DIR` names the repository, so git never searches for one. This also works with `safe.bareRepository=explicit`.
    await safeGit(['push', ...push.lease, '--', url, `${commit}:refs/heads/${push.branch}`], { cwd: repositoryDir, env: { ...push.env, GIT_DIR: repositoryDir }, timeoutMs: push.timeoutMs });
  } finally {
    await remove(repositoryDir);
  }
  return commit;
}
