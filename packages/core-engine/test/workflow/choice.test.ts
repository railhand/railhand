import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chosenOption, optionLines } from '../../src/workflow/choice.ts';
import { question } from '../builders.ts';

const Q = { ...question('Q-1', 'Which currency?'), options: ['USD', 'EUR', 'No currency handling'], recommended: 'No currency handling' };

test('TC-351 the option lines name each option with its letter, the recommended one and the other option', () => {
  assert.deepEqual(optionLines(Q), ['A: USD', 'B: EUR', 'C (recommended): No currency handling', 'D: other, please describe']);
});

test('TC-351 an answer that is a letter gives the text of that option, in any case and with a note', () => {
  assert.equal(chosenOption(Q, 'C'), 'No currency handling');
  assert.equal(chosenOption(Q, ' b '), 'EUR');
  assert.equal(chosenOption(Q, 'Option A'), 'USD');
  assert.equal(chosenOption(Q, 'B: because of the contract'), 'EUR (note of the person: because of the contract)');
  assert.equal(chosenOption(Q, 'a, but only for new orders'), 'USD (note of the person: but only for new orders)');
});

test('TC-351 the other letter gives the text of the person, and an empty text is said', () => {
  assert.equal(chosenOption(Q, 'D: Swiss francs'), 'other: Swiss francs');
  assert.equal(chosenOption(Q, 'D - Swiss francs\nwith two decimals'), 'other: Swiss francs\nwith two decimals');
  assert.equal(chosenOption(Q, 'D'), 'other: the person gave no text');
});

test('TC-351 an answer in free words, or a letter that is not an option, has no chosen option', () => {
  assert.equal(chosenOption(Q, 'Use EUR, with two decimals'), undefined);
  assert.equal(chosenOption(Q, 'A new currency is needed'), undefined);
  assert.equal(chosenOption(Q, 'E'), undefined);
  assert.equal(chosenOption(Q, ''), undefined);
});
