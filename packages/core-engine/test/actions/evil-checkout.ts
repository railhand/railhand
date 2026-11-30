import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { runGit, tempDir } from '@railhand/core-testkit';

/** Variables so that the orchestrator `git` ignores the developer's own config in these tests. */
export const CLEAN_GIT_ENV = { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' };

export const HOOKS = ['pre-commit', 'commit-msg', 'post-commit', 'pre-push', 'post-checkout', 'post-merge', 'post-rewrite', 'pre-rebase', 'reference-transaction', 'pre-auto-gc'];

export interface EvilRepo {
  /** The checkout that an agent wrote. */
  checkout: string;
  /** A bare remote with the branch `main`. */
  remote: string;
  /** A folder outside the checkout. Any file in it means that repository code ran. */
  markers: string;
}

/** The names of the files in the marker folder. Empty means that no repository code ran. */
export async function ran(repo: EvilRepo): Promise<string[]> {
  return (await readdir(repo.markers)).sort();
}

/** A checkout with one commit and a bare remote. Nothing is evil yet. */
export async function makeRepo(t: Parameters<typeof tempDir>[0]): Promise<EvilRepo> {
  const root = await tempDir(t);
  const checkout = join(root, 'checkout');
  const remote = join(root, 'remote.git');
  const markers = join(root, 'markers');
  await mkdir(markers);
  await runGit(['init', '-b', 'main', remote, '--bare']);
  await runGit(['init', '-b', 'main', checkout]);
  await writeFile(join(checkout, 'a.txt'), 'one\n');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'first'], { cwd: checkout });
  await runGit(['remote', 'add', 'origin', remote], { cwd: checkout });
  await runGit(['push', 'origin', 'main'], { cwd: checkout });
  return { checkout, remote, markers };
}

function touch(markers: string, name: string): string {
  return `touch '${join(markers, name)}'`;
}

/** What an agent with a shell can write: hooks, command-running config, drivers and attributes. */
export async function makeEvil(repo: EvilRepo): Promise<void> {
  const { checkout, markers } = repo;
  const hooks = join(checkout, '.git', 'hooks');
  await mkdir(hooks, { recursive: true });
  for (const name of HOOKS) {
    const file = join(hooks, name);
    await writeFile(file, `#!/bin/sh\n${touch(markers, `hook-${name}`)}\nexit 0\n`);
    await chmod(file, 0o755);
  }
  const config: [string, string][] = [
    ['core.fsmonitor', `${touch(markers, 'fsmonitor')}; echo`],
    ['core.sshCommand', `${touch(markers, 'sshcommand')}; false`],
    ['credential.helper', `!${touch(markers, 'credential')}; echo`],
    ['core.pager', touch(markers, 'pager')],
    ['core.editor', `${touch(markers, 'editor')}; true`],
    ['sequence.editor', `${touch(markers, 'seqeditor')}; true`],
    ['filter.x.clean', `${touch(markers, 'filter-clean')}; cat`],
    ['filter.x.smudge', `${touch(markers, 'filter-smudge')}; cat`],
    ['filter.p.process', `${touch(markers, 'filter-process')}; cat`],
    ['diff.y.textconv', `${touch(markers, 'textconv')}; cat`],
    ['diff.y.command', touch(markers, 'diff-command')],
    ['diff.external', touch(markers, 'diff-external')],
    ['merge.m.driver', `${touch(markers, 'merge-driver')}; false`],
    ['remote.origin.uploadpack', `${touch(markers, 'uploadpack')}; git-upload-pack`],
    ['remote.origin.receivepack', `${touch(markers, 'receivepack')}; git-receive-pack`],
    ['core.alternateRefsCommand', touch(markers, 'alternate-refs')],
  ];
  for (const [key, value] of config) await runGit(['config', key, value], { cwd: checkout });
  await writeFile(join(checkout, '.gitattributes'), '* filter=x diff=y merge=m\n*.p filter=p\n');
}
