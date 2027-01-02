import { posix, win32 } from 'node:path';

// The optional `name@`, the optional `file:` and the rest of a package spec.
const SPEC = /^(?<name>(?:@[^/\\@]+\/)?[^/\\@:.~][^/\\@:]*@)?(?<file>file:)?(?<path>.*)$/i;
// A scoped name, a URL, and `owner/repo`, which npm reads as a repository of GitHub.
const NOT_A_FOLDER = /^@|[:#]|^[^/\\]+\/[^/\\]+$/;

/** True for a path that npm reads from its current folder. */
function isRelativePath(path: string, hasFilePrefix: boolean, windows: boolean): boolean {
  // `file://...` is a complete URL, and npm reads `~` as the home folder.
  if (hasFilePrefix) return !path.startsWith('//') && !path.startsWith('~');
  if ((windows ? /^(\.|[/\\]|[a-z]:)/i : /^[./]/).test(path)) return true;
  // A folder without `./`, for example `tools/plugins/mine`, and on Windows `tools\mine`.
  return (windows ? /[/\\]/ : /\//).test(path) && !NOT_A_FOLDER.test(path);
}

/**
 * Makes a path in a package spec absolute, because `npm pack` does not run in the folder of the user (AC-211.8). npm reads
 * as a path for example `./x`, `C:\x`, `file:x` and `a/b/c`, each of them also after `name@`. Every other spec stays as it is.
 */
export function absoluteSpec(spec: string, cwd: string, platform: NodeJS.Platform = process.platform): string {
  const windows = platform === 'win32';
  const { name = '', file = '', path = '' } = SPEC.exec(spec)?.groups ?? {};
  if (!isRelativePath(path, file !== '', windows)) return spec;
  return `${name}${file}${(windows ? win32 : posix).resolve(cwd, path)}`;
}
