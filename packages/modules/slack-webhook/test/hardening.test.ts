import assert from 'node:assert/strict';
import { join, sep } from 'node:path';
import { describe, test } from 'node:test';
import { hideHome, isOrchError } from '@railhand/core-api';
import { buildNotification, startFakeHttp } from '@railhand/core-testkit';
import { slackText } from '../src/message.ts';
import { createSlackNotifier } from '../src/notifier.ts';
import { fakeSlack, HOOK_PATH, hookUrl, slackContext, withCoreRetries } from './helpers.ts';

async function failureOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof Error);
    return error;
  }
  throw new assert.AssertionError({ message: 'The call must fail' });
}

/** The part of `ctx.paths` that the text needs, for a home folder of another system. */
const pathsOf = (home: string): { hideHome(text: string): string } => ({ hideHome: (text) => hideHome(text, home) });

function postedText(server: { requests: readonly { json: unknown }[] }, index = 0): string {
  return (server.requests[index]?.json as { text: string }).text;
}

describe('slack-webhook retry and timeout (AC-1603.4)', () => {
  test('TC-1612 a POST is repeated once when Slack answers 5xx once, so one message arrives', async (t) => {
    const server = await startFakeHttp([{ method: 'POST', path: HOOK_PATH, sequence: [{ status: 503, body: 'down' }, { status: 200, body: 'ok' }] }], t);
    const { ctx, calls } = withCoreRetries(await slackContext({ SLACK_DEFAULT: hookUrl(server) }));
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    await notifier.notify(buildNotification());
    assert.equal(server.requests.length, 2);
    assert.equal(calls.length, 1);
  });

  test('TC-1612 a POST is repeated at most once when Slack keeps answering 5xx', async (t) => {
    const server = await startFakeHttp([{ method: 'POST', path: HOOK_PATH, status: 503, body: 'down' }], t);
    const { ctx } = withCoreRetries(await slackContext({ SLACK_DEFAULT: hookUrl(server) }));
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const error = await failureOf(notifier.notify(buildNotification()));
    assert.ok(isOrchError(error));
    assert.equal(error.kind, 'transient');
    assert.equal(error.httpStatus, 503);
    assert.equal(server.requests.length, 2);
  });

  test('TC-1612 a permanent answer is not repeated', async (t) => {
    const server = await startFakeHttp([{ method: 'POST', path: HOOK_PATH, status: 404, body: 'no_service' }], t);
    const { ctx } = withCoreRetries(await slackContext({ SLACK_DEFAULT: hookUrl(server) }));
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    await failureOf(notifier.notify(buildNotification()));
    assert.equal(server.requests.length, 1);
  });

  test('TC-1612 the POST asks for one retry and a timeout of 10 seconds', async (t) => {
    const server = await fakeSlack([HOOK_PATH], t);
    const { ctx, calls } = withCoreRetries(await slackContext({ SLACK_DEFAULT: hookUrl(server) }));
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    await notifier.notify(buildNotification());
    const init = calls[0]?.init;
    assert.deepEqual({ retries: init?.retries, timeoutMs: init?.timeoutMs }, { retries: 1, timeoutMs: 10_000 });
  });

  test('TC-1611 a call that times out gives a transient error without the URL', async () => {
    const base = await slackContext({ SLACK_DEFAULT: 'https://hooks.slack.com/services/SECRETPART' });
    const timeout = new DOMException('The operation timed out', 'TimeoutError');
    const ctx = { ...base, http: { ...base.http, text: () => Promise.reject(timeout) } };
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const error = await failureOf(notifier.notify(buildNotification()));
    assert.ok(isOrchError(error));
    assert.equal(error.kind, 'transient');
    assert.ok(!error.message.includes('SECRETPART'));
  });
});

describe('slack-webhook answers', () => {
  test('TC-1611 an answer 410 (an archived channel) keeps the kind unknown and the status', async (t) => {
    const server = await startFakeHttp([{ method: 'POST', path: HOOK_PATH, status: 410, body: 'channel_is_archived' }], t);
    const { ctx } = withCoreRetries(await slackContext({ SLACK_DEFAULT: hookUrl(server) }));
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const error = await failureOf(notifier.notify(buildNotification()));
    assert.ok(isOrchError(error));
    assert.equal(error.kind, 'unknown');
    assert.equal(error.httpStatus, 410);
    assert.equal(server.requests.length, 1);
  });

  for (const status of [302, 307]) {
    test(`TC-1611 AC-1603.4 a redirect answer ${String(status)} is not followed and rejects with the kind unknown`, async (t) => {
      const server = await startFakeHttp(
        [
          { method: 'POST', path: HOOK_PATH, status, headers: { location: '/elsewhere' } },
          { method: 'GET', path: '/elsewhere', body: 'a sign-in page' },
          { method: 'POST', path: '/elsewhere', body: 'ok' },
        ],
        t,
      );
      const { ctx } = withCoreRetries(await slackContext({ SLACK_DEFAULT: hookUrl(server) }));
      const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
      const error = await failureOf(notifier.notify(buildNotification()));
      assert.ok(isOrchError(error));
      assert.equal(error.kind, 'unknown');
      assert.equal(error.httpStatus, status);
      assert.equal(server.requests.length, 1, 'the message goes to the configured address only');
    });
  }
});

describe('slack-webhook project lookup', () => {
  test('a project key that is an inherited property of an object uses the default entry', async (t) => {
    const server = await fakeSlack([HOOK_PATH], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    await notifier.notify(buildNotification({ storyKey: 'constructor-1' }));
    await notifier.notify(buildNotification({ projectKey: 'toString' }));
    await notifier.notify(buildNotification({ projectKey: '__proto__' }));
    assert.equal(server.requestsTo('POST', HOOK_PATH).length, 3);
  });

  test('a project key that is an inherited property is skipped when there is no default', async (t) => {
    const server = await fakeSlack([], t);
    const ctx = await slackContext({});
    const notifier = createSlackNotifier({ ctx, webhooks: {} });
    await notifier.notify(buildNotification({ projectKey: 'constructor' }));
    assert.equal(server.requests.length, 0);
    assert.equal(ctx.logs.filter((entry) => entry.level === 'info').length, 1);
  });
});

describe('slack-webhook URL rule', () => {
  test('TC-1613 an http URL of a public host is refused and never shown', async () => {
    const ctx = await slackContext({ SLACK_DEFAULT: 'http://hooks.slack.com/services/SECRETPART' });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const error = await failureOf(notifier.notify(buildNotification()));
    assert.ok(isOrchError(error));
    assert.equal(error.kind, 'permanent');
    assert.ok(!error.message.includes('SECRETPART'));
    const check = await notifier.checkWebhooks();
    assert.equal(check.ok, false);
    assert.match(check.message, /SLACK_DEFAULT/);
    assert.ok(!check.message.includes('SECRETPART'));
  });

  test('TC-1613 an https URL and an http URL of a loopback host pass the check', async () => {
    for (const value of ['https://hooks.slack.com/services/T0/B0/X', 'http://127.0.0.1:9/x', 'http://localhost:9/x', 'http://[::1]:9/x']) {
      const ctx = await slackContext({ SLACK_DEFAULT: value });
      const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
      assert.equal((await notifier.checkWebhooks()).ok, true, value);
    }
  });
});

describe('slack-webhook message safety', () => {
  test('TC-1614 a path below the home folder is sent with ~, so the account name does not reach Slack', async (t) => {
    const server = await fakeSlack([HOOK_PATH], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const { home } = ctx.paths;
    await notifier.notify(buildNotification({ title: `Stopped in ${home}`, action: `Read ${home}/work/logs, not ${home}-old/x`, where: join(home, 'railhand', 'BOARD.md') }));
    const url = `https://github.yourcompany.example${home}/pull/7`;
    await notifier.notify(buildNotification({ where: url }));
    assert.equal(postedText(server), `TASK-0001: Stopped in ~\nRead ~/work/logs, not ${home}-old/x\n~${sep}railhand${sep}BOARD.md`);
    assert.ok(postedText(server, 1).endsWith(url), 'a URL is not changed');
  });

  test('TC-1614 a Windows path is shortened in any letter case and with both separators', () => {
    const n = buildNotification({ action: 'Read c:/users/JDoe/notes.md', where: 'C:\\Users\\jdoe\\railhand' });
    assert.equal(slackText(n, pathsOf('C:\\Users\\jdoe\\')), 'TASK-0001: Questions for TASK-0001\nRead ~/notes.md\n~\\railhand');
    // A home folder that is the root of the disk would turn every slash into `~`, so nothing is replaced.
    assert.equal(slackText(buildNotification({ where: '/srv/a' }), pathsOf('/')).split('\n')[2], '/srv/a');
  });

  test('TC-1614 mention characters in the action, the place and the key never stay as markup', async (t) => {
    const server = await fakeSlack([HOOK_PATH], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    await notifier.notify(buildNotification({ storyKey: '<!here>-1', title: 'T', action: 'Ask <!channel> and <@U123>', where: '<!here> <http://x|y>' }));
    const text = postedText(server);
    assert.ok(!text.includes('<'));
    assert.ok(!text.includes('>'));
    assert.equal(text, '&lt;!here&gt;-1: T\nAsk &lt;!channel&gt; and &lt;@U123&gt;\n&lt;!here&gt; &lt;http://x|y&gt;');
  });

  test('TC-1614 a very long title is cut first, so the place line stays', async (t) => {
    const server = await fakeSlack([HOOK_PATH], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    await notifier.notify(buildNotification({ title: 'x'.repeat(10_000), where: 'https://jira.yourcompany.example/browse/TASK-0001' }));
    const lines = postedText(server).split('\n');
    assert.equal(lines.length, 3);
    assert.ok(lines[0]?.endsWith('...'));
    assert.equal(lines[2], 'https://jira.yourcompany.example/browse/TASK-0001');
  });

  test('TC-1614 a cut never leaves half an entity or half a surrogate pair', async (t) => {
    const server = await fakeSlack([HOOK_PATH], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    const fillers = ['&', '<>', '\u{1F600}'];
    for (const filler of fillers) {
      for (let size = 195; size < 205; size += 1) {
        const long = filler.repeat(size * 20);
        await notifier.notify(buildNotification({ title: long, action: long, where: long }));
      }
    }
    assert.equal(server.requests.length, fillers.length * 10);
    for (let index = 0; index < server.requests.length; index += 1) {
      const text = postedText(server, index);
      assert.ok(text.length <= 3000);
      assert.equal(text.split('\n').length, 3);
      assert.ok(text.isWellFormed());
      assert.ok(!/&(?!amp;|lt;|gt;)/.test(text), 'every ampersand starts a whole entity');
    }
  });
});
