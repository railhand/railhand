import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeJira } from './fake-jira.ts';
import { makeModule } from './helpers.ts';

const COMMENT = '/rest/api/3/issue/PAY-1/comment';
const message = { marker: 'railhand:PAY-1:blocked-1', body: 'x' };

function fakeWithStory(): FakeJira {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1', labels: ['railhand'] });
  return fake;
}

type Failure = Error & { kind?: string; httpStatus?: number; retryAfterMs?: number };

test('a Jira call that gets 429 with Retry-After is a transient error that keeps the wait time', async (t) => {
  const { tracker } = await makeModule(t, [{ method: 'POST', path: COMMENT, status: 429, headers: { 'retry-after': '7' }, json: {} }, ...fakeWithStory().routes()]);
  await assert.rejects(tracker.postMessage('PAY-1', message), (error: Failure) => error.kind === 'transient' && error.httpStatus === 429 && error.retryAfterMs === 7000);
});

test('a Jira call that gets 400 is a permanent error', async (t) => {
  const reply = { errorMessages: [], errors: { description: 'The text is not valid.' } };
  const { tracker, server } = await makeModule(t, [{ method: 'POST', path: COMMENT, status: 400, json: reply }, ...fakeWithStory().routes()]);
  await assert.rejects(tracker.postMessage('PAY-1', message), (error: Failure) => error.kind === 'permanent' && error.httpStatus === 400);
  assert.equal(server.requestsTo('POST', COMMENT).length, 1);
});
