import { lstat, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import { pushFromOwnRepository } from '../platform/push-repository.ts';
import type { PushTarget } from '../platform/push-repository.ts';
import { localGitEnv, safeGit } from '../platform/safe-git.ts';
import type { ExecContext } from './context.ts';

export type { PushTarget } from '../platform/push-repository.ts';
export { localGitEnv } from '../platform/safe-git.ts';

/** The `git` calls of the executor: commit, push, fetch and rebase in the checkout of a part. They use an argument list and no shell. */
export interface GitContext {
  cwd: string;
  /** Variables from `CodeHost.gitAuthEnv`. */
  env: Record<string, string>;
  user?: { name: string; email: string } | undefined;
}

function identity(git: GitContext): string[] {
  return git.user === undefined ? [] : ['-c', `user.name=${git.user.name}`, '-c', `user.email=${git.user.email}`];
}

function run(git: GitContext, args: string[], timeoutMs?: number, env: Record<string, string> = {}, network = false): Promise<string> {
  const base = network ? git.env : localGitEnv(git.env);
  return safeGit([...identity(git), ...args], { cwd: git.cwd, env: { ...base, ...env }, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
}

/** The context of the checkout of a part. */
export function gitContext(ctx: ExecContext, cwd: string, env: Record<string, string>): GitContext {
  return { cwd, env, user: ctx.options.gitUser };
}

/** The trailer that makes a commit findable again after a crash (workflow section 4.2). */
export function unitTrailer(unitId: string): string {
  return `Railhand-Unit: ${unitId}`;
}

/**
 * True when a commit with the trailer of the unit is on the branch. With `base` only the commits that `base` does not have are
 * searched. The default branch can have the same unit ID from an earlier story, for example of another `markdown` work folder.
 */
export async function hasUnitCommit(git: GitContext, unitId: string, base?: string): Promise<boolean> {
  const range = base === undefined ? ['HEAD'] : ['HEAD', `^${base}`];
  const found = await run(git, ['log', '--format=%H', '-F', `--grep=${unitTrailer(unitId)}`, '-n', '1', ...range]);
  return found.trim() !== '';
}

/**
 * Stages everything and commits with the trailer. It does nothing when the unit has a commit already or nothing changed. Returns true
 * when a commit was made. `base` is the default branch of the remote, so only the commits of the part are searched.
 */
export async function commitAll(git: GitContext, message: string, unitId: string, base?: string): Promise<boolean> {
  if (await hasUnitCommit(git, unitId, base)) return false;
  await run(git, ['add', '--all']);
  const staged = await run(git, ['diff', '--cached', '--name-only']);
  if (staged.trim() === '') return false;
  await run(git, ['commit', '--message', `${message}\n\n${unitTrailer(unitId)}`]);
  return true;
}

/** The commit that HEAD points to. */
export async function headSha(git: GitContext): Promise<string> {
  return (await run(git, ['rev-parse', 'HEAD'])).trim();
}

/**
 * Pushes the branch from a repository of the engine (AC-606.9), and then notes the push in the checkout: the ref
 * `origin/<branch>` and the upstream of the branch. `force` uses `--force-with-lease=<branch>:<expected>` and never plain `--force` (AC-316.3). `expected` is the commit
 * that the remote branch must have, without it the branch must not exist. A lease without a value would take the last fetch as the
 * expected commit, so it would protect nothing after a fetch.
 */
export async function pushBranch(git: GitContext, target: PushTarget, branch: string, force: boolean, expected?: string): Promise<void> {
  const lease = force ? [`--force-with-lease=${branch}:${expected ?? ''}`] : [];
  const commit = await pushFromOwnRepository({ checkout: git.cwd, target, branch, lease, env: git.env, timeoutMs: 300_000 });
  await run(git, ['update-ref', `refs/remotes/origin/${branch}`, commit]);
  await run(git, ['config', `branch.${branch}.remote`, 'origin']);
  await run(git, ['config', `branch.${branch}.merge`, `refs/heads/${branch}`]);
}

/** True for a push that the remote refused because its branch is not the one that the push expects. A rule of the server is not meant. */
export function isStalePush(error: unknown): boolean {
  return error instanceof OrchError && /\[rejected\].*\((?:stale info|fetch first|non-fast-forward)\)/.test(error.message);
}

/** The commit of `origin/<branch>` after a fetch, or `undefined` when the remote has no such branch. */
export async function remoteBranchSha(git: GitContext, branch: string): Promise<string | undefined> {
  const ref = `refs/remotes/origin/${branch}`;
  const lines = (await run(git, ['for-each-ref', '--format=%(refname) %(objectname)', ref])).split('\n');
  return lines.find((line) => line.startsWith(`${ref} `))?.slice(ref.length + 1);
}

/** How many commits `from` has that `other` does not have. */
export async function commitsOnlyIn(git: GitContext, from: string, other: string): Promise<number> {
  return Number((await run(git, ['rev-list', '--count', from, `^${other}`])).trim());
}

/** Moves the current branch forward to `commit`. It fails when that is not a fast forward or would overwrite a changed file. */
export async function fastForward(git: GitContext, commit: string): Promise<void> {
  await run(git, ['merge', '--ff-only', commit]);
}

/**
 * The merge commits of `base..HEAD` that changed something themselves, for example a conflict that a person solved. A rebase replays
 * no merge commit, so these changes would be lost. A clean merge shows no combined diff and is not listed.
 */
export async function mergesWithOwnChanges(git: GitContext, base: string): Promise<string[]> {
  const text = await run(git, ['log', '--merges', '--cc', '--format=%x00%h', `${base}..HEAD`]);
  return text.split('\0').filter((entry) => entry.includes('\ndiff --')).map((entry) => entry.slice(0, entry.indexOf('\n')));
}

/** Fetches all branches from `origin`. */
export async function fetchOrigin(git: GitContext): Promise<void> {
  await run(git, ['fetch', '--prune', 'origin'], 300_000, {}, true);
}

/** True while a rebase is in progress in the checkout. */
export async function rebaseInProgress(git: GitContext): Promise<boolean> {
  for (const name of ['rebase-merge', 'rebase-apply']) {
    const path = (await run(git, ['rev-parse', '--git-path', name])).trim();
    if (await stat(join(git.cwd, path)).then(() => true, () => false)) return true;
  }
  return false;
}

/** The files with unresolved conflicts, sorted. */
export async function conflictedFiles(git: GitContext): Promise<string[]> {
  const text = await run(git, ['diff', '--name-only', '--diff-filter=U']);
  return text.split('\n').filter((line) => line !== '').sort();
}

/** The one-line list of the commits of the default branch that the part branch does not have. At most `max` lines. */
export async function incomingCommits(git: GitContext, base: string, max = 50): Promise<string> {
  return (await run(git, ['log', '--oneline', `-${String(max)}`, `HEAD..${base}`])).trim();
}

/** Aborts a rebase that was left open. */
export async function abortRebase(git: GitContext): Promise<void> {
  if (await rebaseInProgress(git)) await run(git, ['rebase', '--abort']);
}

/**
 * Starts the rebase onto `base`. Returns the conflicted files, empty when the rebase is clean. A rebase that was left open is aborted first.
 * A merge commit with own changes stops it, because the rebase would drop those changes (AC-316.7).
 */
export async function startRebase(git: GitContext, base: string): Promise<string[]> {
  await abortRebase(git);
  const merges = await mergesWithOwnChanges(git, base);
  if (merges.length > 0) throw new OrchError('permanent', `The branch in ${git.cwd} has a merge commit (${merges.join(', ')}) with own changes, and a rebase would drop them. Rebase the branch yourself and push it, then run "git fetch origin" and "git reset --hard" to the new branch in that folder and resume the part.`, { system: 'git' });
  try {
    await run(git, ['rebase', base]);
    return [];
  } catch (error) {
    const files = await conflictedFiles(git);
    if (files.length === 0) throw error;
    return files;
  }
}

/** A line of a rebase todo list that cannot run a command: a comment, an empty line, `noop` or a plain `pick`. */
const SAFE_TODO_LINE = /^(?:\s*|#.*|noop|(?:pick|p)\s+\S.*)$/;

/** True for a line of a rebase todo list that cannot run a command. */
export function isPlainTodoLine(line: string): boolean {
  return SAFE_TODO_LINE.test(line.replace(/\r$/, ''));
}

/**
 * Refuses a rebase todo list with a line that is not a plain pick (AC-606.7). An agent can write `.git/rebase-merge/git-rebase-todo`,
 * and an `exec` line there would run a program when the rebase goes on.
 */
export async function assertPlainTodo(git: GitContext): Promise<void> {
  const path = (await run(git, ['rev-parse', '--git-path', 'rebase-merge/git-rebase-todo'])).trim();
  const text = await readFile(isAbsolute(path) ? path : join(git.cwd, path), 'utf8').catch(() => '');
  const bad = text.split('\n').find((line) => !isPlainTodoLine(line));
  if (bad !== undefined) throw new OrchError('permanent', `The rebase todo list has a line that is not a plain pick: ${JSON.stringify(bad.slice(0, 80))}. The rebase is not continued.`, { system: 'git' });
}

/** True for a text with the start line and the end line of a conflict. */
function hasConflictMarkers(text: string): boolean {
  return /^<{7} /m.test(text) && /^>{7} /m.test(text);
}

/** The unmerged files that still have conflict markers, sorted. Only a regular file is read, because the agent can write the folder. */
async function filesWithMarkers(git: GitContext): Promise<string[]> {
  const names = (await run(git, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter((name) => name !== '');
  const found: string[] = [];
  for (const name of names) {
    const path = join(git.cwd, name);
    const regular = await lstat(path).then((entry) => entry.isFile(), () => false);
    if (regular && hasConflictMarkers(await readFile(path, 'utf8'))) found.push(name);
  }
  return found.sort();
}

/**
 * Marks the resolved files, continues the rebase onto `base` and returns the files of the next conflict, empty when the rebase is done.
 * With no open rebase and `base` in the branch it is done already: the action runs again after a kill, or the agent ended the rebase.
 * An unmerged file that still has conflict markers is not resolved. Then the rebase does not go on and these files are returned, so
 * no marker is committed. This also holds for a next conflict that a killed process found and did not save.
 */
export async function continueRebase(git: GitContext, base?: string): Promise<string[]> {
  if (base !== undefined && !(await rebaseInProgress(git)) && (await incomingCommits(git, base)) === '') return [];
  await assertPlainTodo(git);
  const open = await filesWithMarkers(git);
  if (open.length > 0) return open;
  await run(git, ['add', '--all']);
  try {
    await run(git, ['-c', 'core.editor=true', 'rebase', '--continue'], undefined, { GIT_EDITOR: 'true' });
    return [];
  } catch (error) {
    const files = await conflictedFiles(git);
    if (files.length === 0) throw error;
    return files;
  }
}

/** The diff of the part against the default branch, as text for an agent. The text is cut to `maxChars` characters. */
export async function diffText(git: GitContext, base: string, maxChars = 200_000): Promise<string> {
  const text = await run(git, ['diff', `${base}...HEAD`]);
  return text.length <= maxChars ? text : `${text.slice(0, maxChars)}\n... (the diff is cut)`;
}

/** The names of the files that the part changed against the base. */
export async function changedNames(git: GitContext, base: string): Promise<string[]> {
  const text = await run(git, ['diff', '--name-only', `${base}...HEAD`]);
  return text.split('\n').filter((line) => line !== '');
}

/** Keeps the first `max` lines of a text and says how many were cut. */
function firstLines(text: string, max: number): string {
  const lines = text.split('\n').filter((line) => line !== '');
  return lines.length <= max ? lines.join('\n') : `${lines.slice(0, max).join('\n')}\n... (${String(lines.length - max)} more lines)`;
}

/** What is in the working tree now: `git status --short --untracked-files=all` and `git diff --stat HEAD`, each cut at `maxLines` lines. */
export async function workingState(git: GitContext, maxLines: number): Promise<{ status: string; stat: string }> {
  const status = await run(git, ['status', '--short', '--untracked-files=all']);
  const stat = await run(git, ['diff', '--stat', 'HEAD']);
  return { status: firstLines(status, maxLines), stat: firstLines(stat, maxLines) };
}
