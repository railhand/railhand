import { symlink } from 'node:fs/promises';
import { directoryLinkType } from '@railhand/core-testkit';

/** Makes one link, like `symlink` of `node:fs/promises`. */
export type MakeLink = (target: string, path: string, type: 'file' | 'dir' | 'junction') => Promise<void>;

/**
 * Makes a link at `path` that a safe reader must refuse. It points to `file`, because only a link to a file shows that
 * the reader does not follow links. Windows without Developer Mode refuses file links with `EPERM`. Only then the link
 * points to `folder`, so the test can still run there, but it proves less.
 */
export async function fileLink(file: string, folder: string, path: string, make: MakeLink = symlink): Promise<void> {
  try {
    await make(file, path, 'file');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    await make(folder, path, directoryLinkType());
  }
}
