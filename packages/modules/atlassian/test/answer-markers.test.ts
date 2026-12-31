import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Notifier } from '@railhand/core-api';
import { buildNotification, buildQuestionRound } from '@railhand/core-testkit';
import { FakeJira } from './fake-jira.ts';
import { makeOnFake } from './helpers.ts';

const QUESTION = { id: 'Q-1', title: 'Which currency?', context: 'No currency.', options: ['USD', 'EUR'], recommended: 'USD' };

function humanComment(fake: FakeJira, id: string, text: string): void {
  const content = text.split('\n').map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] }));
  fake.issues.get('PAY-1')?.comments.push({ id, author: { accountId: 'alex', displayName: 'Alex Roe' }, created: '2026-10-28T11:00:00.000+0100', body: { type: 'doc', version: 1, content } });
}

test('TC-1810 readAnswers still reads a human comment that only mentions the text railhand: in a sentence', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1' });
  const { tracker } = await makeOnFake(t, fake);
  await tracker.postQuestions('PAY-1', buildQuestionRound(1, { marker: 'railhand:PAY-1:round-1', questions: [QUESTION] }));
  humanComment(fake, '900', 'Q1: EUR\nThe marker railhand: was visible in the comment, so I quote it.');
  const answers = await tracker.readAnswers('PAY-1', 1);
  assert.equal(answers?.answers[0]?.text, 'EUR\n\nThe marker railhand: was visible in the comment, so I quote it.');
});

test('TC-1810 readAnswers skips the comments of the module: a posted message and the notifier comment of jira-mention', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1' });
  const made = await makeOnFake(t, fake);
  await made.tracker.postQuestions('PAY-1', buildQuestionRound(1, { marker: 'railhand:PAY-1:round-1', questions: [QUESTION] }));
  await made.tracker.postMessage('PAY-1', { marker: 'railhand:PAY-1:note-1', body: 'Q1: not an answer from a message' });
  const entry = made.instance.adapters.find((adapter) => adapter.port === 'Notifier');
  assert.equal(entry?.port, 'Notifier');
  await (entry as { adapter: Notifier }).adapter.notify(buildNotification({ storyKey: 'PAY-1', report: 'Q1: not an answer from a notification' }));
  assert.equal(await made.tracker.readAnswers('PAY-1', 1), undefined);
  humanComment(fake, '901', 'Q1: USD');
  assert.deepEqual((await made.tracker.readAnswers('PAY-1', 1))?.answers, [{ questionId: 'Q-1', text: 'USD' }]);
});

test('TC-1810 readAnswers skips a comment that starts with the marker line or has the HTML comment form of the marker', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1' });
  const { tracker } = await makeOnFake(t, fake);
  await tracker.postQuestions('PAY-1', buildQuestionRound(1, { marker: 'railhand:PAY-1:round-1', questions: [QUESTION] }));
  humanComment(fake, '902', 'railhand:PAY-1:other\nQ1: first form');
  humanComment(fake, '903', 'Q1: second form\n<!-- railhand:PAY-1:other -->');
  assert.equal(await tracker.readAnswers('PAY-1', 1), undefined);
});
