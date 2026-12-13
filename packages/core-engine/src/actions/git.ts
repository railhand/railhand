import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import { safeGit } from '../platform/safe-git.ts';
import type { ExecContext } from './context.ts';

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

/** The variables with which git takes settings from the environment. `CodeHost.gitAuthEnv` puts the push token into them (D-24). */
const AUTH_VARIABLE = /^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+)$/;

/**
 * The environment of a git call that does not use the network: without the variables that hold the token (AC-606.7).
 * Only `fetch` and `push` need the token. A program that git starts in a local call (for example an `exec` line of a rebase todo list
 * that an agent wrote) then finds no token.
 */
export function localGitEnv(env: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !AUTH_VARIABLE.test(name)));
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

/** True when a commit with the trailer of the unit exists on the branch. */
export async function hasUnitCommit(git: GitContext, unitId: string): Promise<boolean> {
  const found = await run(git, ['log', '--format=%H', '-F', `--grep=${unitTrailer(unitId)}`, '-n', '1', 'HEAD']);
  return found.trim() !== '';
}

/** Stages everything and commits with the trailer. It does nothing when the unit has a commit already or nothing changed. Returns true when a commit was made. */
export async function commitAll(git: GitContext, message: string, unitId: string): Promise<boolean> {
  if (await hasUnitCommit(git, unitId)) return false;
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

/** Pushes the branch. `force` uses `--force-with-lease` and never plain `--force` (AC-316.3). */
export async function pushBranch(git: GitContext, branch: string, force: boolean): Promise<void> {
  await run(git, ['push', ...(force ? ['--force-with-lease'] : []), '--set-upstream', 'origin', `${branch}:${branch}`], 300_000, {}, true);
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

/** Starts the rebase onto `base`. Returns the conflicted files, empty when the rebase is clean. A rebase that was left open is aborted first. */
export async function startRebase(git: GitContext, base: string): Promise<string[]> {
  if (await rebaseInProgress(git)) await run(git, ['rebase', '--abort']);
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

/** Marks the resolved files, continues the rebase and returns the files of the next conflict, empty when the rebase is done. */
export async function continueRebase(git: GitContext): Promise<string[]> {
  await assertPlainTodo(git);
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
