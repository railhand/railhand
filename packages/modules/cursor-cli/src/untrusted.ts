import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModuleContext } from '@railhand/core-api';

/** The hook file of Cursor in a workspace. */
const CURSOR_HOOKS = '.cursor/hooks.json';
/** The settings files of Claude Code in a workspace. The Cursor CLI also runs the hooks of these files. */
const CLAUDE_SETTINGS = ['.claude/settings.json', '.claude/settings.local.json'];

/** True when the error of a file call says that there is no file at the path. */
function isMissing(error: unknown): boolean {
  const { code } = error as NodeJS.ErrnoException;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** True when something is at the path, also a link. A path that cannot be checked counts too. */
async function present(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    return !isMissing(error);
  }
}

/**
 * True when a settings file of Claude Code can start a command: it has the key `hooks`, or it is a link, or it cannot be read
 * or parsed. In the last two cases the module cannot know what the CLI reads. A missing file gives false.
 */
async function mayHaveHooks(path: string): Promise<boolean> {
  try {
    if (!(await lstat(path)).isFile()) return true;
    const settings: unknown = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
    return typeof settings === 'object' && settings !== null && Object.hasOwn(settings, 'hooks');
  } catch (error) {
    return !isMissing(error);
  }
}

/**
 * The first hook file of the checkout, or `undefined`. The file system decides if a name with another letter case is the
 * same file, as it does for the CLI.
 */
async function findHookFile(checkout: string): Promise<string | undefined> {
  if (await present(join(checkout, CURSOR_HOOKS))) return CURSOR_HOOKS;
  for (const file of CLAUDE_SETTINGS) {
    if (await mayHaveHooks(join(checkout, file))) return file;
  }
  return undefined;
}

/**
 * Stops a review request whose checkout has hooks, with a `permanent` error (D-56). The checkout holds code of another person,
 * and the Cursor CLI runs hooks as shell commands without a question. The module knows no option of the CLI that turns them off.
 */
export async function refuseHooks(ctx: Pick<ModuleContext, 'error'>, checkout: string): Promise<void> {
  const file = await findHookFile(checkout);
  if (file === undefined) return;
  throw ctx.error('permanent', `The checkout of the review request has hooks in ${file}, and the Cursor CLI runs hooks as shell commands. The run is not started. Use another agent module for this review, for example pi or claude-code`, { file });
}
