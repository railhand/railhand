import assert from 'node:assert/strict';
import { mkdir, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import type { AuthUser } from '@railhand/core-api';
import { buildStartRequest } from '@railhand/core-testkit';
import { buildEngine } from '../../src/engine/build.ts';
import { createControlApi } from '../../src/engine/control.ts';
import type { ControlOptions } from '../../src/engine/control.ts';
import type { StepFailure } from '../../src/engine/services.ts';
import { readRunLog } from '../../src/log/run-log.ts';
import { buildPartRecord, KEY } from '../builders.ts';
import { buildRecord, makeEngine } from './helpers.ts';
import type { EngineHarness } from './helpers.ts';

const USER: AuthUser = { id: 'u-17', name: 'Una User', groups: [] };
const SECRET = 'very-secret-value-123';

async function audits(h: EngineHarness): Promise<Record<string, unknown>[]> {
  return (await readRunLog(h.paths.processLog)).filter((event) => event.kind === 'audit');
}

async function thrownBy(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return error;
  }
  return undefined;
}

test('a refused call is written to the audit log with the result failed', async (t) => {
  const h = await makeEngine(t);
  const control = createControlApi(h.orch);
  await assert.rejects(() => control.addIssue('NOPE-9', USER));
  await assert.rejects(() => control.act('NOPE-1', 'cancel', USER));
  const events = await audits(h);
  assert.deepEqual(events.map((event) => [event.action, event.target, event.result, event.user]), [['add-issue', 'NOPE-9', 'failed', 'u-17'], ['cancel', 'NOPE-1', 'failed', 'u-17']]);
  await h.orch.stop();
});

test('a write error of the audit log does not hide the result of the call or its error', async (t) => {
  const h = await makeEngine(t);
  await mkdir(h.paths.processLog, { recursive: true });
  const control = createControlApi(h.orch);
  await control.act('', 'check', USER);
  assert.equal((await readdir(h.paths.requestsDir)).filter((name) => name.endsWith('.json')).length, 1);
  await assert.rejects(() => control.addIssue('NOPE-9', USER), /tracker has no issue with this key/);
  await h.orch.stop();
});

test('an error of the control API has the system control and keeps the kind that it had', async (t) => {
  const h = await makeEngine(t);
  Object.assign(h.tracker, { startReview: () => Promise.reject(new OrchError('transient', 'The code host is busy', { system: 'github' })) });
  const control = createControlApi(h.orch);
  const plain = await thrownBy(() => control.act('NOPE-1', 'cancel', USER));
  assert.ok(plain instanceof OrchError);
  assert.deepEqual([plain.kind, plain.system], ['permanent', 'control']);
  const kept = await thrownBy(() => control.addIssue('https://github.yourcompany.example/o/r/pull/1', USER));
  assert.ok(kept instanceof OrchError);
  assert.deepEqual([kept.kind, kept.system, kept.message], ['transient', 'control', 'The code host is busy']);
  await h.orch.stop();
});

test('status, listStories and queue mask a registered secret', async (t) => {
  const h = await makeEngine(t);
  h.orch.engine.masker.register(SECRET);
  await h.addStory(buildRecord('IMPLEMENTING', { owner: `owner-${SECRET}` }));
  h.tracker.readIssue = (key) => Promise.resolve({ key, title: `Title with ${SECRET}`, description: '', kind: 'feature', status: 'open', isFinal: false, priority: 3, labels: [], comments: [], links: [], attachments: [] } as never);
  const unit = { id: 'TASK-0001:a:1', storyKey: 'TASK-0001', step: 'a', tier: 3, storyPriority: 3, readySince: '2026-10-28T10:00:00.000Z', agent: true, needs: [], reason: `CI failed with ${SECRET}`, actions: [] };
  Object.defineProperty(h.orch, 'waiting', { get: () => [unit] });
  const options: ControlOptions = { moduleChecks: [{ module: 'github', ok: false, message: `bad token ${SECRET}` }] };
  const control = createControlApi(h.orch, options);
  const answers = [await control.status(), await control.listStories({}), await control.queue()];
  assert.doesNotMatch(JSON.stringify(answers), new RegExp(SECRET));
  assert.match(JSON.stringify(answers[1]), /Title with/);
  assert.equal((await control.queue()).length, 1);
  await h.orch.stop();
});

test('TC-868 the engine hides a registered secret before the stack of a bug is cut', async (t) => {
  const h = await makeEngine(t);
  h.orch.engine.masker.register('first-half\nsecond-half');
  const reported: StepFailure[] = [];
  h.orch.engine.sink.report = (failure) => {
    reported.push(failure);
  };
  const bug = new TypeError('cannot read the field');
  bug.stack = [...Array.from({ length: 19 }, (_, index) => `line ${String(index + 1)}`), 'key first-half', 'second-half rest'].join('\n');
  h.tracker.acceptStart = () => Promise.reject(bug);
  await h.orch.engine.executor.execute([{ kind: 'accept-start', request: buildStartRequest(), owner: 'jdoe', idempotencyKey: 'k' }]);
  assert.equal(reported[0]?.logExcerpt?.split('\n').at(-1), 'key *** rest');
  await h.orch.stop();
});

test('TC-1235 the composed engine hides a registered secret in a reply and keeps the e-mail address of a person (AC-804.8)', async (t) => {
  const h = await makeEngine(t);
  h.options.masker?.register(SECRET);
  const engine = await buildEngine(h.options, () => undefined);
  const part = buildPartRecord({ number: 1, state: 'PR_REVIEW', subTaskKey: `${KEY}-01`, pr: { number: 1, url: 'https://github.yourcompany.example/yourcompany/sample/pull/1' } });
  await h.addStory(buildRecord('IMPLEMENTING', { repository: 'github:yourcompany/sample', parts: [part] }));
  const repo = { hostId: 'github', owner: 'yourcompany', name: 'sample' };
  await h.host.openDraftPullRequest(repo, { title: 't', body: 'b', head: 'ai/x', base: 'main' });
  const first = { id: 'c1', author: 'jdoe', authorType: 'User' as const, body: 'Use test@test.com', createdAt: '2026-10-28T09:00:00Z' };
  h.host.addThread(repo, 1, { id: 'human-1', isResolved: false, isOutdated: false, authorType: 'User', comments: [first] });
  await engine.executor.execute([{ kind: 'reply-thread', storyKey: KEY, part: 1, threadId: 'human-1', reply: `test@test.com ${SECRET}`, withCommitLink: false, resolve: false, idempotencyKey: 'r-1' }]);
  assert.equal(h.host.calls.of('replyToThread')[0]?.args[3], 'test@test.com ***\n\n<!-- r-1 -->');
});
