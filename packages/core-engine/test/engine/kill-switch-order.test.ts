import assert from 'node:assert/strict';
import { chmod } from 'node:fs/promises';
import { test } from 'node:test';
import type { Action } from '../../src/workflow/actions.ts';
import { readKillSwitch, writeKillSwitch } from '../../src/engine/kill-switch.ts';
import { KEY } from '../builders.ts';
import { buildRecord, makeEngine } from './helpers.ts';

const TIME = '2026-10-28T10:00:00.000Z';

/** Makes the work folder read only for the call of `work`, so the kill switch file cannot be written. */
async function withReadOnlyFolder(dir: string, work: () => Promise<void>): Promise<void> {
  await chmod(dir, 0o555);
  try {
    await work();
  } finally {
    await chmod(dir, 0o755);
  }
}

test('saveKillSwitch turns the switch on and stops the units even when the file cannot be written', { skip: process.platform === 'win32' }, async (t) => {
  const h = await makeEngine(t);
  await withReadOnlyFolder(h.workDir, async () => {
    await assert.rejects(() => h.orch.saveKillSwitch(true, 'u-17'));
    assert.equal(h.orch.killSwitch, true);
  });
  assert.equal(await readKillSwitch(h.workDir), undefined);
  await h.orch.stop();
});

test('a tick does not turn the switch off again when its ON could not be saved over an old OFF file', { skip: process.platform === 'win32' }, async (t) => {
  const h = await makeEngine(t);
  await writeKillSwitch(h.workDir, { on: false, user: 'u-17', time: TIME });
  await withReadOnlyFolder(h.workDir, async () => {
    await assert.rejects(() => h.orch.saveKillSwitch(true, 'u-17'));
    await h.orch.loadKillSwitch();
    assert.equal(h.orch.killSwitch, true);
  });
  await h.orch.saveKillSwitch(false, 'u-17');
  assert.equal(h.orch.killSwitch, false, 'a good save of OFF ends the unsaved ON');
  await h.orch.stop();
});

test('a load that reads the file while saveKillSwitch runs never turns the new value back', async (t) => {
  const h = await makeEngine(t);
  await writeKillSwitch(h.workDir, { on: false, user: 'u-17', time: TIME });
  for (let round = 0; round < 20; round += 1) {
    const load = h.orch.loadKillSwitch();
    const save = h.orch.saveKillSwitch(true, 'u-17');
    await Promise.all([load, save]);
    assert.equal(h.orch.killSwitch, true);
    assert.equal((await readKillSwitch(h.workDir))?.on, true);
    await h.orch.saveKillSwitch(false, 'u-17');
  }
  await h.orch.stop();
});

test('a kill switch that is set while the actions of a tick run keeps the ready units from starting', async (t) => {
  const h = await makeEngine(t);
  const record = buildRecord('ANALYZING');
  record.handled.commentIds.push(`railhand:${KEY}:knowledge-ready`);
  await h.addStory(record);
  h.units.queue('analyze-requirements', {});
  const { executor } = h.orch.engine;
  const execute = executor.execute.bind(executor);
  let leadActions = 0;
  Object.assign(executor, {
    execute: async (actions: readonly Action[]) => {
      const report = await execute(actions);
      // The Team Lead actions of the tick are the ones that run before the units start.
      if (actions.some((action) => action.kind === 'lead')) {
        leadActions += 1;
        h.orch.setKillSwitch(true);
      }
      return report;
    },
  });
  const report = await h.orch.tick({ poll: false });
  assert.equal(leadActions, 1);
  assert.deepEqual(report.started, []);
  await h.orch.stop();
});
