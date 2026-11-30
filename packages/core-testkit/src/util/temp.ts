import type { TestContext } from 'node:test';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const pending = new Set<string>();
let exitHookSet = false;

function removeAllSync(): void {
  for (const dir of pending) rmSync(dir, { recursive: true, force: true });
  pending.clear();
}

/**
 * Makes a temp folder (with its real path, so `git` and path checks agree).
 * With a test context the folder is removed when that test ends. Without one it is removed when the process ends.
 */
export async function tempDir(t?: TestContext): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'railhand-test-')));
  if (t === undefined) {
    pending.add(dir);
    if (!exitHookSet) {
      exitHookSet = true;
      process.once('exit', removeAllSync);
    }
  } else {
    t.after(async () => {
      await rm(dir, { recursive: true, force: true });
    });
  }
  return dir;
}
