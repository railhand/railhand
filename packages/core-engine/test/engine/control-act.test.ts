import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { AuthUser } from '@railhand/core-api';
import { buildStartRequest } from '@railhand/core-testkit';
import { createControlApi } from '../../src/engine/control.ts';
import { readRunLog } from '../../src/log/run-log.ts';
import { buildRecord, makeEngine } from './helpers.ts';
import { buildPartRecord } from '../builders.ts';

const USER: AuthUser = { id: 'u-17', name: 'Una User', email: 'una@yourcompany.example', groups: [] };

async function audits(file: string): Promise<Record<string, unknown>[]> {
  return (await readRunLog(file)).filter((event) => event.kind === 'audit');
}

test('act cancel writes a request file, the next tick cancels the story, and the audit event has the user', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('BLOCKED', { stateBefore: 'ANALYZING' }));
  const control = createControlApi(h.orch);
  await control.act('TASK-0001', 'cancel', USER);
  await h.orch.settled();
  await h.orch.tick();
  await h.orch.stop();
  assert.equal((await h.state.load('TASK-0001'))?.state, 'CANCELLED');
  const events = await audits(h.paths.runLog('TASK-0001'));
  assert.equal(events.length, 1);
  assert.equal(events[0]?.user, 'u-17');
  assert.equal(events[0].userName, 'Una User');
  assert.equal(events[0].action, 'cancel');
  assert.equal(events[0].target, 'TASK-0001');
  assert.equal(events[0].storyKey, 'TASK-0001');
  assert.equal(events[0].tool, 'control-api');
});

test('act resume for a sub-task key reaches the part, and the audit event names the story', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'CODING', subTaskKey: 'TASK-0001-01' })] }));
  await h.tracker.upsertSubTask('TASK-0001', { number: 1, title: 't', description: 'd', state: 'BLOCKED', specHash: 'h', requirementIds: [], dependsOn: [] });
  await createControlApi(h.orch).act('TASK-0001-01', 'resume', USER);
  await h.orch.settled();
  await h.orch.tick();
  await h.orch.stop();
  assert.equal((await h.state.load('TASK-0001'))?.parts[0]?.state, 'CODING');
  assert.equal((await audits(h.paths.runLog('TASK-0001')))[0]?.target, 'TASK-0001-01');
});

test('TC-380 act cancel for a sub-task key is refused, writes no request file and is audited as failed', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'CODING', subTaskKey: 'TASK-0001-01' })] }));
  await assert.rejects(() => createControlApi(h.orch).act('TASK-0001-01', 'cancel', USER), /TASK-0001-01 is a sub-task of the story TASK-0001. Only a whole story can be cancelled/);
  assert.equal((await readdir(h.paths.requestsDir).catch(() => [])).length, 0);
  assert.deepEqual((await audits(h.paths.runLog('TASK-0001'))).map((event) => [event.action, event.target, event.result]), [['cancel', 'TASK-0001-01', 'failed']]);
  await h.orch.stop();
});

test('act check makes the next tick poll the tracker, and it needs no key', async (t) => {
  const h = await makeEngine(t);
  const control = createControlApi(h.orch);
  await control.act('', 'check', USER);
  await h.orch.settled();
  await h.orch.stop();
  assert.ok(h.tracker.calls.of('findStarts').length > 0);
  assert.equal((await audits(h.paths.processLog))[0]?.action, 'check');
});

test('act with an unknown key or action gives a plain error and writes no request file', async (t) => {
  const h = await makeEngine(t);
  const control = createControlApi(h.orch);
  await assert.rejects(() => control.act('NOPE-1', 'cancel', USER), /"NOPE-1" is not the key of a story or a sub-task that is tracked/);
  await assert.rejects(() => control.act('TASK-0001', 'destroy' as never, USER), /not allowed/);
  await assert.rejects(() => control.act('../x', 'cancel', USER), /not the key/);
  assert.equal((await readdir(h.paths.requestsDir).catch(() => [])).length, 0);
  // A refused call is audited with the result failed (C-09). Before, it was not audited at all.
  assert.deepEqual((await audits(h.paths.processLog)).map((event) => event.result), ['failed', 'failed', 'failed']);
  await h.orch.stop();
});

test('setKillSwitch changes the orchestrator at once and writes an audit event with the user', async (t) => {
  const h = await makeEngine(t);
  const control = createControlApi(h.orch);
  await control.setKillSwitch(true, USER);
  assert.equal(h.orch.killSwitch, true);
  assert.equal((await control.status()).killSwitch, true);
  await control.setKillSwitch(false, USER);
  assert.equal(h.orch.killSwitch, false);
  const events = await audits(h.paths.processLog);
  assert.deepEqual(events.map((event) => [event.action, event.result, event.user]), [['kill-switch-on', 'done', 'u-17'], ['kill-switch-off', 'done', 'u-17']]);
  await h.orch.stop();
});

test('addIssue with a key queues the start for the next tick and returns the key', async (t) => {
  const h = await makeEngine(t);
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0900', title: 'From the page' }));
  const control = createControlApi(h.orch);
  const result = await control.addIssue(' TASK-0900 ', USER);
  assert.equal(result.key, 'TASK-0900');
  assert.match(result.message, /saved for the next tick/);
  // The start is a request file (AC-813.1). The tick that the call wakes handles it, so the story gets its record.
  await h.orch.settled();
  assert.equal((await h.state.load('TASK-0900'))?.key, 'TASK-0900');
  const events = await audits(h.paths.processLog);
  assert.deepEqual([events[0]?.action, events[0]?.target, events[0]?.user], ['add-issue', 'TASK-0900', 'u-17']);
  await h.orch.stop();
});

test('addIssue with an issue URL uses the key in the URL', async (t) => {
  const h = await makeEngine(t);
  await h.tracker.acceptStart(buildStartRequest({ key: 'PROJ-1234', title: 'From a URL' }));
  const result = await createControlApi(h.orch).addIssue('https://yourcompany.atlassian.net/browse/PROJ-1234', USER);
  assert.equal(result.key, 'PROJ-1234');
  await h.orch.stop();
});

test('addIssue with a story file uses the tracker, and with a pull request URL it makes a review request', async (t) => {
  const h = await makeEngine(t);
  Object.assign(h.tracker, { startFromFile: (path: string) => Promise.resolve(`inbox/${basename(path)}`), startReview: (url: string) => Promise.resolve(`inbox/review-${String(url.length)}`) });
  const file = join(h.workDir, 'story.md');
  await writeFile(file, '# story');
  const control = createControlApi(h.orch);
  assert.match((await control.addIssue(file, USER)).message, /Story file saved: inbox\/story.md/);
  const url = 'https://github.yourcompany.example/o/r/pull/12';
  const review = await control.addIssue(url, USER);
  assert.match(review.message, /Review request saved/);
  assert.equal(review.url, url);
  await h.orch.stop();
});

test('addIssue refuses a story file path in service mode', async (t) => {
  const h = await makeEngine(t);
  const file = join(h.workDir, 'story.md');
  await writeFile(file, '# story');
  const service = createControlApi(h.orch, { mode: 'service' });
  await assert.rejects(() => service.addIssue(file, USER), /story file path is allowed only in local mode/);
  await h.orch.stop();
});

test('addIssue errors are plain and masked', async (t) => {
  const h = await makeEngine(t);
  const control = createControlApi(h.orch);
  await assert.rejects(() => control.addIssue('', USER), /Enter an issue key/);
  await assert.rejects(() => control.addIssue('x'.repeat(3000), USER), /too long/);
  await assert.rejects(() => control.addIssue('line one\nline two', USER), /one line/);
  await assert.rejects(() => control.addIssue('https://example.invalid/page', USER), /no issue key/);
  await assert.rejects(() => control.addIssue('NOPE-9', USER), /not a story file and the tracker has no issue with this key/);
  await assert.rejects(() => control.addIssue('https://github.yourcompany.example/o/r/pull/1', USER), /cannot make a review request/);
  h.orch.engine.masker.register('very-secret-value-123');
  h.tracker.readIssue = () => Promise.reject(new Error('No permission to edit PROJ-1234 with very-secret-value-123'));
  await assert.rejects(() => control.addIssue('PROJ-1234', USER), (error: Error) => !error.message.includes('very-secret'));
  await h.orch.stop();
});

test('currentTrackerUser finds the user by the email, and gives undefined without an email', async (t) => {
  const h = await makeEngine(t);
  h.tracker.addUser({ id: 'acc-1', name: 'Una User', email: 'una@yourcompany.example' });
  const control = createControlApi(h.orch);
  assert.deepEqual(await control.currentTrackerUser(USER), { id: 'acc-1', name: 'Una User', email: 'una@yourcompany.example' });
  assert.equal(await control.currentTrackerUser({ id: 'x', name: 'No Mail', groups: [] }), undefined);
  h.tracker.findUserByEmail = () => Promise.reject(new Error('tracker down'));
  assert.equal((await control.currentTrackerUser(USER))?.id, 'acc-1');
  assert.equal(await control.currentTrackerUser({ id: 'y', name: 'Y', email: 'other@yourcompany.example', groups: [] }), undefined);
  await h.orch.stop();
});

test('the local user of the login method none is the user of the config', async (t) => {
  const h = await makeEngine(t, { config: { user: { name: 'jdoe' } } });
  h.tracker.setCurrentUser({ id: 'jdoe-id', name: 'J Doe', email: 'jdoe@yourcompany.example' });
  const control = createControlApi(h.orch);
  assert.equal((await control.currentTrackerUser({ id: 'local', name: 'Local user', groups: [] }))?.id, 'jdoe-id');
  await h.orch.stop();
});
