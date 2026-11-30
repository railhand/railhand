import { lstat, realpath } from 'node:fs/promises';
import { sep } from 'node:path';
import { OrchError } from '@railhand/core-api';

/** True when `path` is a regular file (not a symlink, FIFO, socket or device) and it stays inside `root` after links of the folders are resolved. Nothing is opened. */
export async function isRegularFileInside(root: string, path: string): Promise<boolean> {
  try {
    if (!(await lstat(path)).isFile()) return false;
    const [base, real] = await Promise.all([realpath(root), realpath(path)]);
    return real.startsWith(base.endsWith(sep) ? base : `${base}${sep}`);
  } catch {
    return false;
  }
}

/** Throws a permanent error unless `path` is a regular file inside `root` (D-37). A FIFO would hang a read, and a symlink could point to a secret outside `root`. */
export async function requireRegularFileInside(root: string, path: string): Promise<void> {
  if (!(await isRegularFileInside(root, path))) {
    throw new OrchError('permanent', `${path} is not a regular file inside ${root}`, { system: 'files' });
  }
}
