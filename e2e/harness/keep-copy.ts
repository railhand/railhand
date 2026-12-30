import { constants } from 'node:fs';
import { cp, rm } from 'node:fs/promises';
import type { TestContext } from 'node:test';

/** Windows can hold a file for a short time after the end of the process that used it, so a removal tries again. */
const REMOVE = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };

/** A copy with the same file times and links. A file system that can share the data of the two files does it. */
const COPY = { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE };

/**
 * Keeps a copy of `folder` next to it. The returned function replaces `folder` with this copy, as often as it is called.
 * The path stays the same, because the state files of a story and git hold absolute paths. The copy is removed after the test.
 */
export async function keepCopy(t: TestContext, folder: string): Promise<() => Promise<void>> {
  const copy = `${folder}-copy`;
  t.after(() => rm(copy, REMOVE));
  await cp(folder, copy, COPY);
  return async () => {
    await rm(folder, REMOVE);
    await cp(copy, folder, COPY);
  };
}
