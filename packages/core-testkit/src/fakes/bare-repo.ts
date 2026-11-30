import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '../util/git.ts';

/**
 * Makes a bare git repository with one commit on `defaultBranch`.
 * The orchestrator can clone it and push branches to it, as it would with a real code host.
 */
export async function initBareRepo(bareDir: string, defaultBranch: string): Promise<void> {
  await mkdir(bareDir, { recursive: true });
  await runGit(['init', '--bare', '--initial-branch', defaultBranch, bareDir]);
  const work = await mkdtemp(`${bareDir}-seed-`);
  try {
    await runGit(['init', '--initial-branch', defaultBranch], { cwd: work });
    await writeFile(join(work, 'README.md'), '# Sample repository\n');
    await runGit(['add', 'README.md'], { cwd: work });
    await runGit(['commit', '--message', 'Initial commit'], { cwd: work });
    await runGit(['push', bareDir, defaultBranch], { cwd: work });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** The commit that a branch points to, or `undefined` when the branch does not exist. */
export async function branchSha(bareDir: string, branch: string): Promise<string | undefined> {
  try {
    return (await runGit(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: bareDir })).trim();
  } catch {
    return undefined;
  }
}

/** The names of all branches. */
export async function listBranches(bareDir: string): Promise<string[]> {
  const text = await runGit(['for-each-ref', '--format=%(refname:short)', 'refs/heads'], { cwd: bareDir });
  return text.split('\n').filter((line) => line !== '');
}
