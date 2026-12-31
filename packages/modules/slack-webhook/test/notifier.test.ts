import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import type { Notification } from '@railhand/core-api';
import { buildNotification, describeNotifierContract, type FakeHttpServer } from '@railhand/core-testkit';
import { createSlackNotifier } from '../src/notifier.ts';
import { fakeSlack, HOOK_PATH, hookUrl, slackContext } from './helpers.ts';

/** A notification without a story key. */
function withoutStory(overrides: Partial<Notification>): Notification {
  const notification = buildNotification(overrides);
  delete notification.storyKey;
  return notification;
}

const contractServers: FakeHttpServer[] = [];
after(async () => {
  for (const server of contractServers) await server.close();
});

describeNotifierContract('slack-webhook notifier contract', async () => {
  const server = await fakeSlack();
  contractServers.push(server);
  const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
  return createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
});

describe('slack-webhook notify', () => {
  test('TC-1606 a project without an entry posts to the default URL with the text of AC-1603.1', async (t) => {
    const server = await fakeSlack([HOOK_PATH], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    await notifier.notify(buildNotification({ projectKey: 'PROJ' }));
    const posts = server.requestsTo('POST', HOOK_PATH);
    assert.equal(posts.length, 1);
    assert.equal(server.requests.length, 1);
    const post = posts[0];
    assert.ok(post);
    assert.deepEqual(post.json, {
      text: 'TASK-0001: Questions for TASK-0001\nAnswer the questions\nstories/TASK-0001/questions.md',
    });
    assert.match(post.headers['content-type'] ?? '', /^application\/json/);
  });

  test('TC-1606 AC-1603.1 an entry for the project key wins over the default', async (t) => {
    const server = await fakeSlack(['/services/proj', '/services/default'], t);
    const ctx = await slackContext({ SLACK_PROJ: hookUrl(server, '/services/proj'), SLACK_DEFAULT: hookUrl(server, '/services/default') });
    const notifier = createSlackNotifier({ ctx, webhooks: { PROJ: 'SLACK_PROJ', default: 'SLACK_DEFAULT' } });
    await notifier.notify(buildNotification({ projectKey: 'PROJ' }));
    assert.equal(server.requestsTo('POST', '/services/proj').length, 1);
    assert.equal(server.requests.length, 1);
  });

  test('TC-1606 AC-1603.1 without a project key the notifier uses the prefix of the story key, else the default', async (t) => {
    const server = await fakeSlack(['/services/proj', '/services/default'], t);
    const ctx = await slackContext({ SLACK_PROJ: hookUrl(server, '/services/proj'), SLACK_DEFAULT: hookUrl(server, '/services/default') });
    const notifier = createSlackNotifier({ ctx, webhooks: { PROJ: 'SLACK_PROJ', default: 'SLACK_DEFAULT' } });
    await notifier.notify(buildNotification({ storyKey: 'PROJ-12' }));
    await notifier.notify(buildNotification({ storyKey: 'OTHER-1' }));
    await notifier.notify(withoutStory({}));
    assert.equal(server.requestsTo('POST', '/services/proj').length, 1);
    assert.equal(server.requestsTo('POST', '/services/default').length, 2);
  });

  test('TC-1609 AC-1603.1 without an entry and without a default the notification is skipped with an info line', async (t) => {
    const server = await fakeSlack([], t);
    const ctx = await slackContext({});
    const notifier = createSlackNotifier({ ctx, webhooks: { OTHER: 'SLACK_OTHER' } });
    await notifier.notify(buildNotification({ projectKey: 'PROJ' }));
    assert.equal(server.requests.length, 0);
    // The logger of the CLI starts at the level `info`, so a line below it would not be seen.
    assert.deepEqual(ctx.logs.map((entry) => entry.level), ['info']);
    assert.match(ctx.logs[0]?.message ?? '', /no webhook/i);
  });

});

describe('slack-webhook message', () => {
  test('AC-1603.2 the message has no recipient data, no report and no mention', async (t) => {
    const server = await fakeSlack([HOOK_PATH], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    await notifier.notify(
      buildNotification({
        kind: 'blocked',
        title: 'Blocked <!channel> <@U123ABC> & more',
        action: 'Read the report',
        report: 'The report names Jane Doe.',
      }),
    );
    const body = server.requests[0]?.body ?? '';
    assert.ok(!body.includes('Jane'));
    assert.ok(!body.includes('jdoe'));
    assert.ok(!body.includes('report names'));
    const text = (server.requests[0]?.json as { text: string }).text;
    assert.ok(!text.includes('<'));
    assert.ok(!text.includes('>'));
    assert.match(text, /Blocked &lt;!channel&gt; &lt;@U123ABC&gt; &amp; more/);
  });

  test('TC-1614 AC-1603.1 line breaks inside a part become a space, so the message keeps three lines', async (t) => {
    const server = await fakeSlack([HOOK_PATH], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    await notifier.notify(buildNotification({ title: 'A\nB', action: 'C\r\nD', where: 'E\tF' }));
    const text = (server.requests[0]?.json as { text: string }).text;
    assert.equal(text, 'TASK-0001: A B\nC  D\nE F');
  });

  test('AC-1603.1 the key falls back to the project key, then to the kind', async (t) => {
    const server = await fakeSlack([HOOK_PATH], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    await notifier.notify(withoutStory({ projectKey: 'PROJ' }));
    await notifier.notify(withoutStory({ kind: 'process-crash' }));
    const texts = server.requests.map((request) => (request.json as { text: string }).text.split(':')[0]);
    assert.deepEqual(texts, ['PROJ', 'process-crash']);
  });

  test('TC-1614 FR-1603 a very long text is cut', async (t) => {
    const server = await fakeSlack([HOOK_PATH], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const notifier = createSlackNotifier({ ctx, webhooks: { default: 'SLACK_DEFAULT' } });
    await notifier.notify(buildNotification({ title: 'x'.repeat(10_000) }));
    const text = (server.requests[0]?.json as { text: string }).text;
    assert.ok(text.length <= 3000);
    assert.ok(text.split('\n')[0]?.endsWith('...'));
  });
});
