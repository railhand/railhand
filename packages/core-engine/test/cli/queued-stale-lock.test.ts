import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { ensureWorkDir } from '../../src/work/layout.ts';
import { acquireLock } from '../../src/work/lock.ts';
import { makeCli } from './helpers.ts';

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

test('AC-802.2 a queued command that takes over a stale lock records the process crash', async (t) => {
  const cli = await makeCli(t);
  await ensureWorkDir(cli.workDir);
  const lock = await acquireLock(cli.workDir, 999_999, cli.clock, () => false);
  assert.ok('heartbeat' in lock);
  // The process 999999 is dead. `check` takes the stale lock, acts and releases it.
  const { code } = await cli.run(['check'], { isAlive: (pid) => pid === process.pid });
  assert.equal(code, 0);
  assert.equal(await exists(cli.paths.lockFile), false);
  assert.match(await readFile(cli.paths.processLog, 'utf8'), /process crash/);
});

test('AC-802.2 a queued command with no stale lock records no crash', async (t) => {
  const cli = await makeCli(t);
  assert.equal((await cli.run(['check'])).code, 0);
  const log = (await exists(cli.paths.processLog)) ? await readFile(cli.paths.processLog, 'utf8') : '';
  assert.equal(log.includes('process crash'), false);
});
