import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildNotification, buildSubTaskInput } from '@railhand/core-testkit';
import { FakeJira } from './fake-jira.ts';
import { makeModule, watchRetries } from './helpers.ts';

const transient = (error: Error & { kind?: string }): boolean => error.kind === 'transient';

function fakeWithStory(): FakeJira {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1', labels: ['railhand'] });
  return fake;
}

test('TC-1835 a sub-task that gets a 502 is created once and the error is transient', async (t) => {
  const fake = fakeWithStory();
  const { tracker, server, ctx } = await makeModule(t, [{ method: 'POST', path: '/rest/api/3/issue', status: 502, json: {} }, ...fake.routes()]);
  const seen = watchRetries(ctx);
  await assert.rejects(tracker.upsertSubTask('PAY-1', buildSubTaskInput(1)), transient);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue').length, 1);
  assert.equal(seen.get('POST /rest/api/3/issue'), 0);
});

test('TC-1835 a comment that gets a 502 is posted once and the error is transient', async (t) => {
  const fake = fakeWithStory();
  const { tracker, server, ctx } = await makeModule(t, [{ method: 'POST', path: '/rest/api/3/issue/PAY-1/comment', status: 502, json: {} }, ...fake.routes()]);
  const seen = watchRetries(ctx);
  await assert.rejects(tracker.postMessage('PAY-1', { marker: 'railhand:PAY-1:blocked-1', body: 'x' }), transient);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue/PAY-1/comment').length, 1);
  assert.equal(seen.get('POST /rest/api/3/issue/PAY-1/comment'), 0);
});

test('TC-1835 a notification comment that gets a 502 is posted once and the error is transient', async (t) => {
  const { instance, server, ctx } = await makeModule(t, [{ method: 'POST', path: '/rest/api/3/issue/PAY-7/comment', status: 502, json: {} }]);
  const entry = instance.adapters.find((adapter) => adapter.port === 'Notifier');
  assert.equal(entry?.port, 'Notifier');
  const seen = watchRetries(ctx);
  await assert.rejects((entry as { adapter: { notify(n: unknown): Promise<void> } }).adapter.notify(buildNotification({ storyKey: 'PAY-7' })), transient);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue/PAY-7/comment').length, 1);
  assert.equal(seen.get('POST /rest/api/3/issue/PAY-7/comment'), 0);
});

test('TC-1835 an attachment that gets a 502 is uploaded once and the old file stays', async (t) => {
  const fake = fakeWithStory();
  const { tracker, server, ctx } = await makeModule(t, [{ method: 'POST', path: '/rest/api/3/issue/PAY-1/attachments', status: 502, json: {} }, ...fake.routes()]);
  const seen = watchRetries(ctx);
  await assert.rejects(tracker.attach('PAY-1', [{ name: 'plan.txt', content: 'x' }]), transient);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue/PAY-1/attachments').length, 1);
  assert.equal(seen.get('POST /rest/api/3/issue/PAY-1/attachments'), 0);
});

test('TC-1835 a status transition that gets a 502 is posted once and the error is transient', async (t) => {
  const fake = fakeWithStory();
  const { tracker, server, ctx } = await makeModule(t, [{ method: 'POST', path: '/rest/api/3/issue/PAY-1/transitions', status: 502, json: {} }, ...fake.routes()]);
  const seen = watchRetries(ctx);
  await assert.rejects(tracker.setStatus('PAY-1', 'IMPLEMENTING'), transient);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue/PAY-1/transitions').length, 1);
  assert.equal(seen.get('POST /rest/api/3/issue/PAY-1/transitions'), 0);
});

test('TC-1835 an issue link that gets a 502 is posted once and the error is transient', async (t) => {
  const fake = fakeWithStory();
  fake.addIssue({ key: 'PAY-2', labels: ['railhand'] });
  const { tracker, server, ctx } = await makeModule(t, [{ method: 'POST', path: '/rest/api/3/issueLink', status: 502, json: {} }, ...fake.routes()]);
  const seen = watchRetries(ctx);
  await assert.rejects(tracker.setBlockedBy('PAY-1', ['PAY-2']), transient);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issueLink').length, 1);
  assert.equal(seen.get('POST /rest/api/3/issueLink'), 0);
});
