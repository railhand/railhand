import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildQuestionRound } from '@railhand/core-testkit';
import { at, makeFixture, openStory, put, read, touch } from './helpers.ts';

test('TC-1105 postQuestions writes an open round and never touches an older round', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker } = fixture.runtime;
  await tracker.postQuestions(key, buildQuestionRound(1));
  const first = await read(fixture.dir, `stories/${key}/questions/round-01.md`);
  assert.match(first, /^status: open$/m);
  assert.match(first, /^marker: railhand:TASK-0001:round-1$/m);
  assert.match(first, /## Q1\. Which currency\?/);
  assert.match(first, /Context: The amount has no currency\./);
  assert.match(first, /- A \(recommended\): USD/);
  assert.match(first, /- B: EUR/);
  assert.match(first, /- C: other, please describe/);
  assert.match(first, /write the letter of the option that you choose, for example "B"/);
  assert.match(first, /"D: my own answer"/);
  assert.match(first, /^Answer:$/m);
  assert.equal(await tracker.readAnswers(key, 1), undefined);
  const path = join(fixture.dir, `stories/${key}/questions/round-01.md`);
  await put(fixture.dir, `stories/${key}/questions/round-01.md`, first.replace('status: open', 'status: answered').replace('Answer:', 'Answer: USD, please'));
  await touch(path, 5);
  const round1 = await read(fixture.dir, `stories/${key}/questions/round-01.md`);
  await tracker.postQuestions(key, buildQuestionRound(2, { questions: [
    { id: 'Q-7', title: 'First', context: 'c', options: ['x'], recommended: 'x' },
    { id: 'Q-8', title: 'Second', context: 'c', options: [], recommended: '' },
  ] }));
  assert.equal(await read(fixture.dir, `stories/${key}/questions/round-01.md`), round1);
  await tracker.postQuestions(key, buildQuestionRound(1));
  assert.equal(await read(fixture.dir, `stories/${key}/questions/round-01.md`), round1);
  const text = (await read(fixture.dir, `stories/${key}/questions/round-02.md`)).replace('status: open', 'status: answered');
  const answered = text
    .replace('Answer:\n\n## Q2.', 'Answer: line one\nline two\n\n- a list item\n\n```\n# not a heading\n```\n\n## Q2.')
    .replace(/Answer:\n$/, 'Answer:\nthe second answer\n\n');
  await put(fixture.dir, `stories/${key}/questions/round-02.md`, answered);
  const answers = await tracker.readAnswers(key, 2);
  assert.equal(answers?.round, 2);
  assert.ok(answers);
  assert.deepEqual(answers.answers.map((answer) => answer.questionId), ['Q-7', 'Q-8']);
  assert.equal(at(answers.answers, 0).text, 'line one\nline two\n\n- a list item\n\n```\n# not a heading\n```');
  assert.equal(at(answers.answers, 1).text, 'the second answer');
  const signals = await tracker.readSignals(key, { status: 'x' });
  assert.deepEqual(signals.map((signal) => signal.kind), ['answered']);
  assert.equal(await tracker.readAnswers(key, 5), undefined);
  assert.ok((await readFile(path, 'utf8')).includes('USD, please'));
});

test('TC-1105 a context with a heading does not hide the answer', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker } = fixture.runtime;
  await tracker.postQuestions(key, buildQuestionRound(1, { questions: [
    { id: 'Q-1', title: 'Which\nformat?', context: 'The story says:\r\n## Acceptance criteria\n```\n- round the value', options: ['as\n# the story says'], recommended: 'as\n# the story says' },
    { id: 'Q-2', title: 'Limit?', context: 'c', options: ['b'], recommended: 'b' },
  ] }));
  const path = `stories/${key}/questions/round-01.md`;
  const text = await read(fixture.dir, path);
  assert.match(text, /^## Q1\. Which format\?$/m);
  assert.match(text, /^Context: The story says: ## Acceptance criteria ``` - round the value$/m);
  assert.match(text, /^- A \(recommended\): as # the story says$/m);
  await put(fixture.dir, path, text.replace('status: open', 'status: answered').replace(/^Answer:$/gm, 'Answer: A'));
  const answers = await tracker.readAnswers(key, 1);
  assert.deepEqual(answers?.answers, [{ questionId: 'Q-1', text: 'A' }, { questionId: 'Q-2', text: 'A' }]);
});
