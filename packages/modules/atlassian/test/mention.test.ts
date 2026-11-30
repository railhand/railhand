import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Notifier } from '@railhand/core-api';
import { buildNotification } from '@railhand/core-testkit';
import { renderNotification } from '../src/mention.ts';
import { makeModule } from './helpers.ts';

const COMMENT = { method: 'POST', path: '/rest/api/3/issue/:key/comment', json: { id: '10' } };

async function notifierOf(t: Parameters<typeof makeModule>[0]): Promise<{ notifier: Notifier; server: Awaited<ReturnType<typeof makeModule>>['server']; logs: Awaited<ReturnType<typeof makeModule>>['ctx']['logs'] }> {
  const made = await makeModule(t, [COMMENT]);
  const entry = made.instance.adapters.find((adapter) => adapter.port === 'Notifier');
  assert.equal(entry?.port, 'Notifier');
  return { notifier: (entry as { adapter: Notifier }).adapter, server: made.server, logs: made.ctx.logs };
}

test('TC-1817 a blocked notification for two recipients is one comment with two mention nodes', async (t) => {
  const { notifier, server } = await notifierOf(t);
  assert.equal(notifier.id, 'jira-mention');
  await notifier.notify(
    buildNotification({
      kind: 'blocked',
      storyKey: 'PAY-7',
      title: 'PAY-7 is blocked',
      action: 'Look at the report',
      where: 'https://github.yourcompany.example/org/repo/pull/3',
      report: 'The gates failed twice.',
      recipients: [
        { id: 'acc-1', name: 'Jane Doe' },
        { id: 'acc-2', name: 'Bob Roe' },
      ],
    }),
  );
  const posts = server.requestsTo('POST', '/rest/api/3/issue/PAY-7/comment');
  assert.equal(posts.length, 1);
  const body = (posts[0]?.json as { body: { content: { type: string; content?: { type: string; attrs?: { id: string; text: string } }[] }[] } }).body;
  const mentions = body.content.flatMap((node) => node.content ?? []).filter((node) => node.type === 'mention');
  assert.deepEqual(mentions.map((node) => node.attrs), [{ id: 'acc-1', text: '@Jane Doe' }, { id: 'acc-2', text: '@Bob Roe' }]);
  const text = JSON.stringify(body);
  assert.match(text, /PAY-7 is blocked/);
  assert.match(text, /The gates failed twice\./);
  assert.match(text, /railhand:PAY-7:notify-blocked-/);
});

test('TC-1817 each notification posts a new comment, and a notification without a story only writes a log line', async (t) => {
  const { notifier, server, logs } = await notifierOf(t);
  await notifier.notify(buildNotification({ storyKey: 'PAY-7' }));
  await notifier.notify(buildNotification({ storyKey: 'PAY-7' }));
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue/PAY-7/comment').length, 2);
  await notifier.notify({ kind: 'process-crash', title: 'Crash', action: 'Look at the log', where: 'logs/run.log', recipients: [] });
  assert.equal(server.requests.length, 2);
  assert.ok(logs.some((entry) => entry.level === 'debug' && entry.message.includes('no story')));
});

test('TC-1817 a file path is shown as code and a URL as a link', () => {
  assert.match(renderNotification(buildNotification({ where: 'stories/PAY_1/questions.md' })), /Where: `stories\/PAY_1\/questions\.md`/);
  assert.match(renderNotification(buildNotification({ where: 'https://x.example/a' })), /Where: \[https:\/\/x\.example\/a\]\(https:\/\/x\.example\/a\)/);
});
