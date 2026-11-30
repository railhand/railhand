import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AuthUser } from '@railhand/core-api';
import { tempDir } from '@railhand/core-testkit';
import { createControlApi } from '../../src/engine/control.ts';
import { KILL_SWITCH_FILE, readKillSwitch } from '../../src/engine/kill-switch.ts';
import { makeEngine } from './helpers.ts';

const USER: AuthUser = { id: 'u-17', name: 'Una User', groups: [] };
const ON = { on: true, user: '', time: '' };

async function readOf(t: Parameters<typeof tempDir>[0], content: string | undefined): Promise<Awaited<ReturnType<typeof readKillSwitch>>> {
  const dir = await tempDir(t);
  if (content !== undefined) await writeFile(join(dir, KILL_SWITCH_FILE), content);
  return readKillSwitch(dir);
}

test('a missing kill switch file gives no saved state, so the config value is used', async (t) => {
  assert.equal(await readOf(t, undefined), undefined);
});

test('a good kill switch file is read with its user and time', async (t) => {
  const file = JSON.stringify({ schemaVersion: 1, on: false, user: 'u-17', time: '2026-10-28T10:00:00.000Z' });
  assert.deepEqual(await readOf(t, file), { on: false, user: 'u-17', time: '2026-10-28T10:00:00.000Z' });
});

test('a file that cannot be understood turns the kill switch on: broken JSON, no object, a newer schemaVersion, a wrong shape', async (t) => {
  assert.deepEqual(await readOf(t, '{"schemaVersion":1,"on":'), ON);
  assert.deepEqual(await readOf(t, 'null'), ON);
  assert.deepEqual(await readOf(t, JSON.stringify({ schemaVersion: 2, on: false, user: 'x', time: 'y' })), ON);
  assert.deepEqual(await readOf(t, JSON.stringify({ on: false })), ON);
  assert.deepEqual(await readOf(t, JSON.stringify({ schemaVersion: 1, on: 'no' })), ON);
});

test('a kill switch file that cannot be read, because it is a folder, turns the kill switch on', async (t) => {
  const dir = await tempDir(t);
  await mkdir(join(dir, KILL_SWITCH_FILE));
  assert.deepEqual(await readKillSwitch(dir), ON);
});

test('a tick with a broken kill switch file stops the work, and setting it off from the page repairs the file', async (t) => {
  const h = await makeEngine(t);
  await writeFile(join(h.workDir, KILL_SWITCH_FILE), 'not json');
  await h.orch.tick({ poll: false });
  assert.equal(h.orch.killSwitch, true);
  await createControlApi(h.orch).setKillSwitch(false, USER);
  await h.orch.tick({ poll: false });
  assert.equal(h.orch.killSwitch, false);
  await h.orch.stop();
});
