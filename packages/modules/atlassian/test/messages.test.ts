import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildQuestionRound } from '@railhand/core-testkit';
import type { AdfNode } from '../src/jira/adf-types.ts';
import { containsMarker, parseAnswerText } from '../src/jira/messages.ts';
import { FakeJira } from './fake-jira.ts';
import { makeOnFake } from './helpers.ts';

const MARKER = 'railhand:PAY-1:blocked-1';
const people = [
  { id: 'acc-1', name: 'Jane Doe' },
  { id: 'acc-2', name: 'Alex Roe' },
];

function textOf(node: AdfNode): string {
  return node.text ?? (node.content ?? []).map(textOf).join('');
}

test('TC-1810 a comment that has the marker is not posted again', async (t) => {
  const fake = new FakeJira();
  const issue = fake.addIssue({ key: 'PAY-1' });
  issue.comments.push({ id: '55', author: { accountId: 'jdoe', displayName: 'Jane Doe' }, created: '2026-10-28T10:00:00.000+0000', body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: MARKER }] }] } });
  const { tracker, server } = await makeOnFake(t, fake);
  assert.deepEqual(await tracker.postMessage('PAY-1', { marker: MARKER, body: 'The story is blocked.' }), { id: '55' });
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue/PAY-1/comment').length, 0);
});

test('TC-1810 a new comment has mention nodes and the marker as the last paragraph', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1' });
  const { tracker, server } = await makeOnFake(t, fake);
  await tracker.postMessage('PAY-1', { marker: MARKER, body: 'The story is **blocked**.\n\n- reason one', mentions: people });
  const body = (server.requestsTo('POST', '/rest/api/3/issue/PAY-1/comment')[0]?.json as { body: { type: string; version: number; content: AdfNode[] } }).body;
  assert.equal(body.type, 'doc');
  assert.equal(body.version, 1);
  const mentions = (body.content[0]?.content ?? []).filter((node) => node.type === 'mention');
  assert.deepEqual(mentions.map((node) => node.attrs), [{ id: 'acc-1', text: '@Jane Doe' }, { id: 'acc-2', text: '@Alex Roe' }]);
  assert.equal(textOf(body.content[body.content.length - 1] ?? { type: 'x' }), MARKER);
  assert.equal(body.content[1]?.type, 'paragraph');
  assert.equal(body.content[2]?.type, 'bulletList');
});

test('TC-1810 a marker does not match a longer marker', () => {
  assert.equal(containsMarker('railhand:PAY-1:round-20', 'railhand:PAY-1:round-2'), false);
  assert.equal(containsMarker('text railhand:PAY-1:round-2\nmore', 'railhand:PAY-1:round-2'), true);
});

test('TC-1810 a question round is posted once and the answers of a person are read', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1' });
  const { tracker, server } = await makeOnFake(t, fake);
  const round = buildQuestionRound(2, {
    marker: 'railhand:PAY-1:round-2',
    mentions: people,
    questions: [
      { id: 'Q-1', title: 'Which currency?', context: 'The amount has no currency.', options: ['USD', 'EUR'], recommended: 'USD' },
      { id: 'Q-2', title: 'Which limit?', context: 'No limit is named.', options: ['10', '20'], recommended: '10' },
    ],
  });
  await tracker.postQuestions('PAY-1', round);
  await tracker.postQuestions('PAY-1', round);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue/PAY-1/comment').length, 1);
  assert.equal(await tracker.readAnswers('PAY-1', 2), undefined);
  assert.equal(await tracker.readAnswers('PAY-1', 1), undefined);
  const issue = fake.issues.get('PAY-1');
  const answer = (id: string, text: string): void => {
    issue?.comments.push({ id, author: { accountId: 'alex', displayName: 'Alex Roe' }, created: '2026-10-28T11:00:00.000+0100', body: { type: 'doc', version: 1, content: text.split('\n').map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })) } });
  };
  answer('900', 'Q1: EUR, always\nbecause of the contract');
  answer('901', 'Q2: 20');
  const answers = await tracker.readAnswers('PAY-1', 2);
  assert.deepEqual(answers?.answers, [
    { questionId: 'Q-1', text: 'EUR, always\n\nbecause of the contract' },
    { questionId: 'Q-2', text: '20' },
  ]);
  assert.equal(answers.answeredAt, '2026-10-28T10:00:00.000Z');
  const text = textOf({ type: 'doc', content: (issue?.comments[0]?.body as { content: AdfNode[] }).content });
  assert.match(text, /Q1\. Which currency\?/);
  assert.match(text, /A \(recommended\): USD/);
  assert.match(text, /C: other, please describe/);
  assert.match(text, /letter of the option that you choose, for example "Q1: B"/);
  assert.match(text, /"Q2: D, my own answer"/);
});

test('TC-1810 answer lines are read by the question number and later lines belong to the answer', () => {
  const answers = parseAnswerText('Intro line\nQ2) second\nmore\nQ1 - first\nQ9: no such question', ['a', 'b']);
  assert.deepEqual(answers, [
    { questionId: 'a', text: 'first\nQ9: no such question' },
    { questionId: 'b', text: 'second\nmore' },
  ]);
});

test('TC-1810 readIssue gives Markdown text, comments with authors, links and attachments', async (t) => {
  const fake = new FakeJira();
  const issue = fake.addIssue({ key: 'PAY-1', summary: 'Add discount endpoint', labels: ['railhand'] });
  issue.description = { type: 'doc', version: 1, content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Goal' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Add ' }, { type: 'text', text: 'it', marks: [{ type: 'strong' }] }, { type: 'text', text: ' now ' }, { type: 'text', text: 'docs', marks: [{ type: 'link', attrs: { href: 'https://docs.yourcompany.example' } }] }] }] };
  issue.comments.push({ id: '7', author: { accountId: 'alex', displayName: 'Alex Roe' }, created: '2026-10-28T11:00:00.000+0100', body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'mention', attrs: { id: 'jdoe', text: '@Jane Doe' } }, { type: 'text', text: ' please check' }] }] } });
  issue.attachments.push({ id: '70', filename: 'notes.txt', content: 'attached text' });
  fake.links.push({ id: '5', blocker: 'PAY-9', blocked: 'PAY-1' });
  const { tracker } = await makeOnFake(t, fake);
  const read = await tracker.readIssue('PAY-1');
  assert.equal(read.text, '## Goal\n\nAdd **it** now [docs](https://docs.yourcompany.example)');
  assert.deepEqual([read.type, read.kind, read.status, read.isFinal, read.priority], ['Story', 'feature', 'To Do', false, 4]);
  assert.equal(read.comments[0]?.body, '@Jane Doe please check');
  assert.equal(read.comments[0].created, '2026-10-28T10:00:00.000Z');
  assert.equal(read.comments[0].author?.id, 'alex');
  assert.deepEqual(read.links.map((link) => [link.key, link.relation]), [['PAY-9', 'is blocked by']]);
  assert.equal(new TextDecoder().decode(await read.attachments[0]?.read()), 'attached text');
  assert.equal(read.reporter?.email, 'jdoe@yourcompany.example');
});

test('TC-1810 a bug type gives the kind bug and a final status gives isFinal', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-2', type: { id: '10004', name: 'Bug', subtask: false }, status: { id: '12', name: 'Done' } });
  const { tracker } = await makeOnFake(t, fake);
  const read = await tracker.readIssue('PAY-2');
  assert.deepEqual([read.kind, read.isFinal], ['bug', true]);
});

test('TC-1819 the answers of an approval round are read by its number', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1' });
  const { tracker } = await makeOnFake(t, fake);
  const question = { id: 'Q-1', title: 'Which currency?', context: 'No currency.', options: ['USD', 'EUR'], recommended: 'USD' };
  const approval = { id: 'profile-approval-0123456789abcdef', title: 'Approve the commands', context: 'The commands are listed.', options: ['approve', 'change'], recommended: 'approve' };
  await tracker.postQuestions('PAY-1', buildQuestionRound(1, { marker: 'railhand:PAY-1:round-1', questions: [question] }));
  await tracker.postQuestions('PAY-1', buildQuestionRound(2, { marker: 'railhand:PAY-1:approval-2', questions: [approval] }));
  const comments = fake.issues.get('PAY-1')?.comments;
  comments?.push({ id: '900', author: { accountId: 'alex', displayName: 'Alex Roe' }, created: '2026-10-28T11:00:00.000+0100', body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Q1: approve' }] }] } });
  assert.deepEqual((await tracker.readAnswers('PAY-1', 2))?.answers, [{ questionId: 'profile-approval-0123456789abcdef', text: 'approve' }]);
});

test('TC-1810 readIssue does not give the history file of the module as an attachment of the story', async (t) => {
  const fake = new FakeJira();
  const issue = fake.addIssue({ key: 'PAY-1' });
  issue.attachments.push({ id: '70', filename: 'state-history.json', content: '[]' }, { id: '71', filename: 'notes.txt', content: 'notes' });
  const { tracker } = await makeOnFake(t, fake);
  assert.deepEqual((await tracker.readIssue('PAY-1')).attachments.map((file) => file.name), ['notes.txt']);
});

test('TC-1810 the comments of all pages are read, so a marker on page 2 stops a second post', async (t) => {
  const fake = new FakeJira();
  fake.pageSize = 2;
  const issue = fake.addIssue({ key: 'PAY-1' });
  const comment = (id: string, value: string) => ({ id, author: { accountId: 'alex', displayName: 'Alex Roe' }, created: '2026-10-28T10:00:00.000+0000', body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }] } });
  issue.comments.push(comment('1', 'first'), comment('2', 'second'), comment('3', MARKER));
  const { tracker, server } = await makeOnFake(t, fake);
  assert.deepEqual(await tracker.postMessage('PAY-1', { marker: MARKER, body: 'x' }), { id: '3' });
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue/PAY-1/comment').length, 0);
  assert.deepEqual(server.requestsTo('GET', '/rest/api/3/issue/PAY-1/comment').map((request) => request.query.startAt), ['0', '2']);
});
