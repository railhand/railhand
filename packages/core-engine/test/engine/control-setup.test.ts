import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import type { AuthUser } from '@railhand/core-api';
import { createControlApi } from '../../src/engine/control.ts';
import { readRunLog } from '../../src/log/run-log.ts';
import { KEY, readyRecord } from '../builders.ts';
import { makeEngine } from './helpers.ts';

const USER: AuthUser = { id: 'u-17', name: 'Una User', groups: [] };
const REFUSAL = 'The orchestrator runs in setup mode. Restart it with railhand serve to work on stories';
const CHECKS = [{ module: 'atlassian', ok: false, message: 'status Code Review not found' }];

function refused(error: unknown): boolean {
  return error instanceof OrchError && error.kind === 'permanent' && error.message === REFUSAL;
}

test('TC-844 in setup mode addIssue, act and setKillSwitch are refused, and each refusal is audited as failed', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(readyRecord('ANALYZING'));
  const control = createControlApi(h.orch, { setupMode: true, moduleChecks: CHECKS });
  await assert.rejects(control.addIssue('DEMO-1', USER), refused);
  await assert.rejects(control.act(KEY, 'cancel', USER), refused);
  await assert.rejects(control.setKillSwitch(true, USER), refused);
  assert.equal(h.orch.killSwitch, false);
  const audit = (await readRunLog(h.paths.processLog)).filter((event) => event.kind === 'audit');
  assert.deepEqual(audit.map((event) => [event.action, event.result, event.user]), [['add-issue', 'failed', 'u-17'], ['cancel', 'failed', 'u-17'], ['kill-switch-on', 'failed', 'u-17']]);
});

test('TC-844 in setup mode the reads work and status has setupMode and the failed module check', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(readyRecord('ANALYZING'));
  const control = createControlApi(h.orch, { setupMode: true, moduleChecks: CHECKS });
  assert.deepEqual((await control.listStories({})).map((story) => story.key), [KEY]);
  assert.deepEqual(await control.queue(), []);
  assert.deepEqual(await control.listFailures({}), []);
  assert.equal(await control.getFailure('F-1'), undefined);
  await control.currentTrackerUser(USER);
  const status = await control.status();
  assert.equal(status.setupMode, true);
  assert.deepEqual(status.moduleChecks.map((check) => [check.module, check.ok]), [['atlassian', false]]);
});

test('TC-844 without setup mode the status has no setupMode and a change works as before', async (t) => {
  const h = await makeEngine(t);
  const control = createControlApi(h.orch);
  assert.equal((await control.status()).setupMode, undefined);
  await control.act('', 'check', USER);
  await control.setKillSwitch(true, USER);
  assert.equal(h.orch.killSwitch, true);
});
