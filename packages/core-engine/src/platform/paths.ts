import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

/** Options of `expandPath`. Tests set them to check another system. */
export interface ExpandPathOptions {
  platform?: NodeJS.Platform;
  home?: string;
}

/** True for `~` alone and for a text that starts with `~/` or `~\`. `~user` is not one of them. */
function startsWithHome(value: string): boolean {
  return value === '~' || value.startsWith('~/') || value.startsWith('~\\');
}

/**
 * Turns a leading `~` into the home folder and `/` into the separator of the system (AC-806.3).
 * `~user` is not expanded.
 */
export function expandPath(path: string, options: ExpandPathOptions = {}): string {
  const platform = options.platform ?? process.platform;
  const api = platform === 'win32' ? win32 : posix;
  const toSeparator = (text: string): string => (platform === 'win32' ? text.replaceAll('/', '\\') : text);
  if (!startsWithHome(path)) return toSeparator(path);
  const home = options.home ?? homedir();
  return path === '~' ? home : api.join(home, toSeparator(path.slice(2)));
}

/**
 * Expands only a leading `~` and keeps every other text as it is (AC-806.5). It is for a value that can be a path or a name,
 * for example the argument of `plugin add` (`@scope/name`) or the `command` of an agent module (`claude`).
 * The shells of Windows do not replace `~`, so the program does it.
 */
export function expandHome(value: string, options: ExpandPathOptions = {}): string {
  return startsWithHome(value) ? expandPath(value, options) : value;
}
