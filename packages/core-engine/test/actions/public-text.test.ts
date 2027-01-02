import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { ThreadComment } from '@railhand/core-api';
import type { FakeCodeHost } from '@railhand/core-testkit';
import type { Harness } from './harness.ts';
import { KEY, partOf, REPO, setupStory } from './part-setup.ts';

const SECRET = 'registered-secret-value';
const TOKEN = 'ghp_abcdefghijklmnop12345';
const LINK = 'https://github.yourcompany.example/yourcompany/sample/pull/7#discussion_r12';
const NOTHING_SECRET = new RegExp(`${SECRET}|${TOKEN}|jdoe@yourcompany\\.example`);

async function setup(t: TestContext): Promise<{ h: Harness; host: FakeCodeHost }> {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'AI_REVIEW' })]);
  h.masker.register(SECRET);
  assert.ok(h.codeHost !== undefined);
  return { h, host: h.codeHost };
}

function openPr(idempotencyKey: string) {
  const text = { title: `Rotate ${TOKEN} and ${SECRET}`, body: `Log: ${SECRET}, owner jdoe@yourcompany.example. See ${LINK}` };
  return { kind: 'open-or-update-pr' as const, storyKey: KEY, part: 1, text, openComments: [`copilot: remove ${SECRET}`], warnings: [`Warning about ${TOKEN}`], idempotencyKey };
}

test('TC-883 the title and the body of a new and of an updated pull request and a comment are masked, links and hidden keys stay (AC-804.8)', async (t) => {
  const { h, host } = await setup(t);
  await h.executor.execute([openPr('pr-1')]);
  await h.executor.execute([openPr('pr-2')]);
  const sent = [host.calls.of('openDraftPullRequest'), host.calls.of('updatePullRequest')];
  assert.deepEqual(sent.map((calls) => calls.length), [1, 1]);
  assert.doesNotMatch(JSON.stringify(sent), NOTHING_SECRET);
  const pr = host.pullRequests(REPO)[0];
  assert.equal(pr?.title, 'Rotate *** and ***');
  assert.ok(pr.body.startsWith(`Log: ***, owner j***@yourcompany.example. See ${LINK}\n`), pr.body);
  assert.match(pr.body, /copilot: remove \*\*\*/);
  assert.match(pr.body, /Warning about \*\*\*/);

  // The value is also a part of the hidden key. The key is added after the mask, so it stays whole.
  h.masker.register('rebase-comment');
  const comment = { kind: 'post-pr-comment' as const, storyKey: KEY, part: 1, body: `Conflicts: ${SECRET}`, idempotencyKey: 'railhand:TASK-0001:rebase-comment-01-1' };
  await h.executor.execute([comment]);
  assert.equal(host.createdReviews(REPO, 1)[0]?.body, 'Conflicts: ***\n\n<!-- railhand:TASK-0001:rebase-comment-01-1 -->');
});

function comment(id: string, authorType: 'Bot' | 'User', body: string): ThreadComment {
  return { id, author: id, authorType, body, createdAt: '2026-10-28T09:00:00Z' };
}

test('TC-884 a reply keeps an e-mail address that a person wrote in the thread and masks all other values (AC-313.6)', async (t) => {
  const { h, host } = await setup(t);
  await h.executor.execute([openPr('pr-1')]);
  const comments = [
    comment('person', 'User', `Use Test@test.com here. My key was ${TOKEN} and ${SECRET}.`),
    comment('bot', 'Bot', 'Reported by bot@yourcompany.example'),
    comment('own', 'User', 'Done for old@yourcompany.example\n\n<!-- railhand:TASK-0001:reply-01-1 -->'),
  ];
  host.addThread(REPO, 1, { id: 'human-1', isResolved: false, isOutdated: false, authorType: 'User', comments });
  host.addThread(REPO, 1, { id: 'other-1', isResolved: false, isOutdated: false, authorType: 'User', comments: [comment('else', 'User', 'else@yourcompany.example')] });
  const addresses = 'test@test.com bot@yourcompany.example old@yourcompany.example else@yourcompany.example x.test@test.com';
  const reply = `${addresses} ${TOKEN} ${SECRET} ${LINK}`;
  await h.executor.execute([{ kind: 'reply-thread', storyKey: KEY, part: 1, threadId: 'human-1', reply, withCommitLink: false, resolve: false, idempotencyKey: 'railhand:TASK-0001:reply-01-2' }]);
  assert.deepEqual(host.calls.of('replyToThread').map((call) => call.args[3]), [
    `test@test.com b***@yourcompany.example o***@yourcompany.example e***@yourcompany.example x***@test.com *** *** ${LINK}\n\n<!-- railhand:TASK-0001:reply-01-2 -->`,
  ]);
});
