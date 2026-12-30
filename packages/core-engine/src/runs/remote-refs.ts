import { basename, dirname } from 'node:path';
import { safeGit } from '../platform/safe-git.ts';

/**
 * A guard for the remote tracking refs (`refs/remotes`) of a checkout that an agent can write. The gates compare the work
 * with `origin/<default>`. An agent that moves this ref to its own commit would hide that commit from them.
 */

/** Ref name to object ID, or to `ref: <target>` for a symbolic ref such as `origin/HEAD`. */
export type RemoteRefs = ReadonlyMap<string, string>;

const SYMBOLIC = 'ref: ';

/**
 * A knowledge source clone (`<clone root>/.knowledge/<repository>/`) is shared by stories, so a knowledge step can fetch
 * in it while a run reads it. Its refs are not watched. Each knowledge step fetches them again.
 */
export function isSharedClone(checkout: string): boolean {
  return basename(dirname(checkout)) === '.knowledge';
}

export async function readRemoteRefs(checkout: string): Promise<RemoteRefs> {
  const out = await safeGit(['for-each-ref', '--format=%(refname) %(objectname) %(symref)', 'refs/remotes'], { cwd: checkout });
  return new Map(
    out
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => {
        const [name = '', id = '', target = ''] = line.trim().split(' ');
        return [name, target === '' ? id : `${SYMBOLIC}${target}`];
      }),
  );
}

/** Puts the remote refs back to the saved state. Gives one text for each change. */
export async function restoreRemoteRefs(checkout: string, before: RemoteRefs): Promise<string[]> {
  const git = (...args: string[]): Promise<string> => safeGit(args, { cwd: checkout });
  const now = await readRemoteRefs(checkout);
  const problems: string[] = [];
  // New refs are removed first, because a new ref `origin/main/x` would block the restore of `origin/main`.
  for (const name of now.keys()) {
    if (before.has(name)) continue;
    await git('update-ref', '--no-deref', '-d', name);
    problems.push(`${name} was added and removed`);
  }
  for (const [name, value] of before) {
    if (now.get(name) === value) continue;
    if (value.startsWith(SYMBOLIC)) await git('symbolic-ref', name, value.slice(SYMBOLIC.length));
    else await git('update-ref', '--no-deref', name, value);
    problems.push(`${name} was ${now.has(name) ? 'changed' : 'deleted'} and restored`);
  }
  return problems;
}
