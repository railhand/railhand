import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isOrchError } from '@railhand/core-api';
import { buildNotification, startFakeHttp } from '@railhand/core-testkit';
import { createSlackNotifier } from '../src/notifier.ts';
import { HOOK_PATH, hookUrl, slackContext } from './helpers.ts';

const SECRET_PATH = '/services/T000/B000/SECRETPART';

async function failureOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof Error);
    return error;
  }
  throw new assert.AssertionError({ message: 'The call must fail' });
}

describe('slack-webhook failures', () => {
  test('TC-1611 FR-1603 an answer 500 rejects with a transient error and the message has no URL', async (t) => {
    const server = await startFakeHttp([{ method: 'POST', path: SECRET_PATH, status: 500, body: 'oops' }], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server, SECRET_PATH) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const error = await failureOf(notifier.notify(buildNotification()));
    assert.ok(isOrchError(error));
    assert.equal(error.kind, 'transient');
    assert.equal(error.system, 'slack-webhook');
    assert.equal(error.details?.httpStatus, 500);
    assert.ok(!error.message.includes('SECRETPART'));
    assert.ok(!error.message.includes(server.url));
  });

  test('TC-1611 FR-1603 an answer 404 (a revoked webhook) rejects with a permanent error', async (t) => {
    const server = await startFakeHttp([{ method: 'POST', path: SECRET_PATH, status: 404, body: 'no_service' }], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server, SECRET_PATH) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const error = await failureOf(notifier.notify(buildNotification()));
    assert.ok(isOrchError(error));
    assert.equal(error.kind, 'permanent');
    assert.equal(error.details?.httpStatus, 404);
  });

  test('TC-1611 FR-1603 an answer 429 rejects with a transient error', async (t) => {
    const server = await startFakeHttp([{ method: 'POST', path: HOOK_PATH, status: 429, body: 'rate_limited' }], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const error = await failureOf(notifier.notify(buildNotification()));
    assert.ok(isOrchError(error));
    assert.equal(error.kind, 'transient');
  });

  test('TC-1611 FR-1603 an answer 429 keeps the HTTP status and the Retry-After time of the call', async (t) => {
    const server = await startFakeHttp([{ method: 'POST', path: HOOK_PATH, status: 429, headers: { 'retry-after': '7' }, body: 'rate_limited' }], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const error = await failureOf(notifier.notify(buildNotification()));
    assert.ok(isOrchError(error));
    assert.equal(error.httpStatus, 429);
    assert.equal(error.retryAfterMs, 7000);
  });

  test('TC-1611 FR-1603 a network failure rejects with a transient error and the message has no URL', async () => {
    const ctx = await slackContext({ SLACK_DEFAULT: 'http://127.0.0.1:1/services/SECRETPART' });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const error = await failureOf(notifier.notify(buildNotification()));
    assert.ok(isOrchError(error));
    assert.equal(error.kind, 'transient');
    assert.ok(!error.message.includes('SECRETPART'));
  });

  test('FR-203 a named variable that is empty rejects with a permanent error that names the variable only', async (t) => {
    const server = await startFakeHttp([], t);
    const ctx = await slackContext({ SLACK_DEFAULT: '' });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const error = await failureOf(notifier.notify(buildNotification()));
    assert.ok(isOrchError(error));
    assert.equal(error.kind, 'permanent');
    assert.match(error.message, /SLACK_DEFAULT/);
    assert.equal(server.requests.length, 0);
  });

  test('TC-1613 FR-203 a value that is not an http or https URL is refused and never shown', async () => {
    const ctx = await slackContext({ SLACK_DEFAULT: 'ftp://secret-host/SECRETPART' });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const error = await failureOf(notifier.notify(buildNotification()));
    assert.ok(isOrchError(error));
    assert.equal(error.kind, 'permanent');
    assert.ok(!error.message.includes('SECRETPART'));
    const broken = await slackContext({ SLACK_DEFAULT: 'not a url SECRETPART' });
    const second = createSlackNotifier({ ctx: broken, webhooks: { default: 'SLACK_DEFAULT' } });
    const secondError = await failureOf(second.notify(buildNotification()));
    assert.ok(!secondError.message.includes('SECRETPART'));
  });
});
