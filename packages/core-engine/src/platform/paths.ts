import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

/** Options of `expandPath`. Tests set them to check another system. */
export interface ExpandPathOptions {
  platform?: NodeJS.Platform;
  home?: string;
}

/**
 * Turns a leading `~` into the home folder and `/` into the separator of the system (AC-806.3).
 * `~user` is not expanded.
 */
export function expandPath(path: string, options: ExpandPathOptions = {}): string {
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  const api = platform === 'win32' ? win32 : posix;
  const toSeparator = (text: string): string => (platform === 'win32' ? text.replaceAll('/', '\\') : text);
  if (path === '~') return home;
  if (path.startsWith('~/') || path.startsWith('~\\')) {
    return api.join(home, toSeparator(path.slice(2)));
  }
  return toSeparator(path);
}
