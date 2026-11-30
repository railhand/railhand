import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AuthUser } from '@railhand/core-api';
import { buildStartRequest } from '@railhand/core-testkit';
import { createControlApi } from '../../src/engine/control.ts';
import { makeEngine } from './helpers.ts';

const USER: AuthUser = { id: 'u-17', name: 'Una User', email: 'una@yourcompany.example', groups: [] };
const LOCAL: AuthUser = { id: 'local', name: 'Local user', groups: [] };

async function issueOfColleague(h: Awaited<ReturnType<typeof makeEngine>>, key: string): Promise<void> {
  await h.tracker.acceptStart(buildStartRequest({ key, title: 'Reported by a colleague', owner: 'colleague' }));
}

test('local mode: a story that is added on the page gets the configured user as owner, not the reporter', async (t) => {
  const h = await makeEngine(t);
  await issueOfColleague(h, 'TASK-0900');
  await createControlApi(h.orch).addIssue('TASK-0900', LOCAL);
  await h.orch.settled();
  assert.equal((await h.state.load('TASK-0900'))?.owner, 'jdoe');
  await h.orch.stop();
});

test('the tracker account of the logged-in user is the owner, so the Jira poll in local mode still finds the story', async (t) => {
  const h = await makeEngine(t, { config: { user: { name: 'jdoe' } } });
  h.tracker.setCurrentUser({ id: 'acc-77', name: 'Una User', email: 'una@yourcompany.example' });
  await issueOfColleague(h, 'TASK-0901');
  await createControlApi(h.orch).addIssue('TASK-0901', LOCAL);
  await h.orch.settled();
  assert.equal((await h.state.load('TASK-0901'))?.owner, 'acc-77');
  assert.deepEqual((await h.tracker.listChanged(undefined)).includes('TASK-0901'), true);
  await h.orch.stop();
});

test('service mode: the owner is the tracker account of the logged-in user, else his login ID', async (t) => {
  const h = await makeEngine(t, { config: { mode: 'service' } });
  await h.orch.stop();
  h.options.mode = 'service';
  await h.restart();
  h.tracker.addUser({ id: 'acc-77', name: 'Una User', email: 'una@yourcompany.example' });
  await issueOfColleague(h, 'TASK-0902');
  await issueOfColleague(h, 'TASK-0903');
  const control = createControlApi(h.orch, { mode: 'service' });
  await control.addIssue('TASK-0902', USER);
  await control.addIssue('TASK-0903', { id: 'u-99', name: 'No Account', groups: [] });
  await h.orch.settled();
  assert.equal((await h.state.load('TASK-0902'))?.owner, 'acc-77');
  assert.equal((await h.state.load('TASK-0903'))?.owner, 'u-99');
  await h.orch.stop();
});

test('addIssue with a key writes a start request file, so the start survives a restart before the next tick', async (t) => {
  const h = await makeEngine(t);
  await issueOfColleague(h, 'TASK-0904');
  await h.orch.stop();
  await createControlApi(h.orch).addIssue('TASK-0904', LOCAL);
  const files = (await readdir(h.paths.requestsDir)).filter((name) => name.endsWith('.json'));
  assert.equal(files.length, 1);
  const request = JSON.parse(await readFile(join(h.paths.requestsDir, files[0] ?? ''), 'utf8')) as { command: string; args: string[]; user: string };
  assert.deepEqual([request.command, request.args, request.user], ['start', ['TASK-0904', '--owner', 'jdoe'], 'local']);
  assert.equal(await h.state.load('TASK-0904'), undefined);
  const next = await h.restart();
  await next.tick();
  await next.stop();
  assert.equal((await h.state.load('TASK-0904'))?.owner, 'jdoe');
});

test('the kill switch is saved in the work folder and is on again after a restart', async (t) => {
  const h = await makeEngine(t);
  await createControlApi(h.orch).setKillSwitch(true, USER);
  await h.orch.stop();
  const restarted = await h.restart();
  assert.equal(restarted.killSwitch, true);
  await createControlApi(restarted).setKillSwitch(false, USER);
  await restarted.stop();
  assert.equal((await h.restart()).killSwitch, false);
  await h.orch.stop();
});

test('killSwitch true in the config wins over a saved off state', async (t) => {
  const h = await makeEngine(t, { config: { killSwitch: true } });
  assert.equal(h.orch.killSwitch, true);
  await createControlApi(h.orch).setKillSwitch(false, USER);
  await h.orch.tick();
  assert.equal(h.orch.killSwitch, true, 'the config still wins');
  assert.equal((await h.restart()).killSwitch, true);
  await h.orch.stop();
});

test('a tick reads the saved kill switch, so a change from another process works', async (t) => {
  const h = await makeEngine(t);
  const { writeKillSwitch } = await import('../../src/engine/kill-switch.ts');
  await writeKillSwitch(h.workDir, { on: true, user: 'other', time: '2026-10-28T10:00:00.000Z' });
  await h.orch.tick({ poll: false });
  assert.equal(h.orch.killSwitch, true);
  await writeKillSwitch(h.workDir, { on: false, user: 'other', time: '2026-10-28T10:01:00.000Z' });
  await h.orch.tick({ poll: false });
  assert.equal(h.orch.killSwitch, false);
  await h.orch.stop();
});
