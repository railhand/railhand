import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FakeHttpReply, RecordedRequest } from '@railhand/core-testkit';
import { fixture, fixtureRoute, makeHost, REPO, REPO_PATH } from './helpers.ts';

const PULL = `${REPO_PATH}/pulls/7`;
const REVIEWS = `${PULL}/reviews`;
const comments = [
  { path: 'src/greeting.ts', line: 2, body: 'Validate the name.' },
  { path: 'src/server.ts', line: 4, body: 'Rename this.' },
];

test('TC-1211 createReview makes one COMMENT review with inline comments on the right side', async (t) => {
  const { host, server } = await makeHost(t, [
    fixtureRoute('GET', PULL, 'pull-draft.json'),
    { method: 'POST', path: REVIEWS, status: 200, fixture: fixture('review-created.json') },
  ]);
  const result = await host.createReview(REPO, 7, { body: 'Review text', comments });
  assert.equal(result.url, 'https://github.com/yourcompany-oss/demo-service/pull/7#pullrequestreview-84');
  const sent = server.requestsTo('POST', REVIEWS);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0]?.json, {
    commit_id: '6dcb09b5b57875f334f61aebed695e2e4193db5e',
    body: 'Review text',
    event: 'COMMENT',
    comments: comments.map((comment) => ({ ...comment, side: 'RIGHT' })),
  });
});

test('TC-1211 the commit SHA of the input is used and the head is not read', async (t) => {
  const { host, server } = await makeHost(t, [{ method: 'POST', path: REVIEWS, fixture: fixture('review-created.json') }]);
  await host.createReview(REPO, 7, { body: 'x', comments: [], commitSha: 'abc123' });
  assert.equal((server.requestsTo('POST', REVIEWS)[0]?.json as { commit_id: string }).commit_id, 'abc123');
  assert.equal(server.requestsTo('GET').length, 0);
});

test('TC-1211 a 422 retries once with the comments in the body and logs the reason', async (t) => {
  const { host, server, ctx } = await makeHost(t, [
    fixtureRoute('GET', PULL, 'pull-draft.json'),
    { method: 'POST', path: REVIEWS, sequence: [{ status: 422, fixture: fixture('review-422.json') }, { fixture: fixture('review-created.json') }] },
  ]);
  const result = await host.createReview(REPO, 7, { body: 'Review text', comments });
  assert.match(result.url, /pullrequestreview-84/);
  const sent = server.requestsTo('POST', REVIEWS);
  assert.equal(sent.length, 2);
  const second = sent[1]?.json as { comments: unknown[]; body: string; event: string };
  assert.deepEqual(second.comments, []);
  assert.equal(second.event, 'COMMENT');
  assert.match(second.body, /Review text/);
  assert.match(second.body, /src\/greeting\.ts:2/);
  assert.match(second.body, /Validate the name\./);
  assert.match(second.body, /src\/server\.ts:4/);
  assert.ok(ctx.logs.some((entry) => entry.level === 'warn' && entry.message.includes('422')));
});

test('TC-1211 a 422 without inline comments is not retried', async (t) => {
  const { host, server } = await makeHost(t, [{ method: 'POST', path: REVIEWS, status: 422, fixture: fixture('review-422.json') }]);
  await assert.rejects(host.createReview(REPO, 7, { body: 'x', comments: [], commitSha: 's' }), (error: Error & { kind?: string }) => error.kind === 'permanent');
  assert.equal(server.requestsTo('POST', REVIEWS).length, 1);
});

test('TC-1211 a very long body made from the comments is cut to the GitHub limit', async (t) => {
  const long = Array.from({ length: 5 }, (_unused, index) => ({ path: `f${String(index)}.ts`, line: 1, body: 'x'.repeat(20_000) }));
  const { host, server } = await makeHost(t, [
    { method: 'POST', path: REVIEWS, sequence: [{ status: 422, json: {} }, { fixture: fixture('review-created.json') }] },
  ]);
  await host.createReview(REPO, 7, { body: 'b', comments: long, commitSha: 's' });
  const body = (server.requestsTo('POST', REVIEWS)[1]?.json as { body: string }).body;
  assert.ok(body.length <= 65_000);
});

const HIDDEN = '<!-- TASK-0001:create-review:1 -->';
const FINDING_MARK = '<!-- railhand:review:0123456789abcdef -->';
/** A body as the engine makes it, over the limit of GitHub: a header, many findings and the hidden key of the write. */
const LONG_BODY = `AI review of this pull request.\n\n${Array.from({ length: 40 }, (_unused, index) => `- finding ${String(index)} ${'x'.repeat(1900)} ${FINDING_MARK}`).join('\n')}\n\n${HIDDEN}`;

/** GitHub answers 422 to a body over 65536 characters. */
function sizeLimit(request: RecordedRequest): FakeHttpReply {
  return (request.json as { body: string }).body.length > 65_536 ? { status: 422, json: {} } : { fixture: fixture('review-created.json') };
}

interface SentReview {
  body: string;
  comments: unknown[];
}

/** Every HTML comment of the text is closed, so no cut comment hides the text after it. */
function assertNoOpenComment(body: string): void {
  assert.equal(body.split('<!--').length, body.split('-->').length);
}

test('TC-1211 a body over the GitHub limit keeps the inline comments and the last hidden marker', async (t) => {
  const { host, server } = await makeHost(t, [{ method: 'POST', path: REVIEWS, reply: sizeLimit }]);
  await host.createReview(REPO, 7, { body: LONG_BODY, comments, commitSha: 's' });
  assert.equal(server.requestsTo('POST', REVIEWS).length, 1);
  const sent = server.requestsTo('POST', REVIEWS)[0]?.json as SentReview;
  assert.equal(sent.comments.length, 2);
  assert.ok(sent.body.length <= 65_000);
  assert.match(sent.body, /^AI review of this pull request\./);
  assert.ok(sent.body.endsWith(`(The text was cut at the GitHub limit.)\n\n${HIDDEN}`));
  assertNoOpenComment(sent.body);
});

test('TC-1211 the body of the second call keeps every inline comment and the hidden marker when it is cut', async (t) => {
  const { host, server } = await makeHost(t, [
    { method: 'POST', path: REVIEWS, sequence: [{ status: 422, json: {} }, { fixture: fixture('review-created.json') }] },
  ]);
  await host.createReview(REPO, 7, { body: LONG_BODY, comments, commitSha: 's' });
  const sent = server.requestsTo('POST', REVIEWS)[1]?.json as SentReview;
  assert.ok(sent.body.length <= 65_000);
  for (const comment of comments) assert.ok(sent.body.includes(`\`${comment.path}:${String(comment.line)}\`: ${comment.body}`));
  assert.ok(sent.body.endsWith(HIDDEN));
  assertNoOpenComment(sent.body);
});

test('TC-1211 the body of the second call ends with the hidden marker when nothing is cut', async (t) => {
  const { host, server } = await makeHost(t, [
    { method: 'POST', path: REVIEWS, sequence: [{ status: 422, json: {} }, { fixture: fixture('review-created.json') }] },
  ]);
  await host.createReview(REPO, 7, { body: `Review text\n\n${HIDDEN}`, comments, commitSha: 's' });
  const sent = server.requestsTo('POST', REVIEWS)[1]?.json as SentReview;
  assert.equal(sent.body, `Review text\n\n- \`src/greeting.ts:2\`: Validate the name.\n- \`src/server.ts:4\`: Rename this.\n\n${HIDDEN}`);
});

test('TC-1216 listReviews gives the submitted reviews with id, author, body and time, and skips pending ones', async (t) => {
  const { host } = await makeHost(t, [fixtureRoute('GET', REVIEWS, 'reviews-list.json')]);
  const reviews = await host.listReviews(REPO, 7);
  assert.deepEqual(
    reviews.map((review) => [review.id, review.author, review.submittedAt, review.state]),
    [
      ['80', 'octocat', '2026-10-28T08:00:00Z', 'APPROVED'],
      ['81', 'railhand-bot', '2026-10-28T09:00:00Z', 'COMMENTED'],
      ['82', 'ghost', '2026-10-28T09:30:00Z', 'DISMISSED'],
    ],
  );
  assert.match(reviews[1]?.body ?? '', /<!-- railhand:review:0123456789abcdef -->/);
  assert.equal(reviews[2]?.body, '');
  assert.equal(reviews[0]?.url, 'https://github.com/yourcompany-oss/demo-service/pull/7#pullrequestreview-80');
});
