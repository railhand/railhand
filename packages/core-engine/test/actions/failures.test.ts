import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import { failureFromError } from '../../src/actions/failures.ts';
import { Masker } from '../../src/log/mask.ts';

const INFO = { storyKey: 'TASK-0001', unitId: 'TASK-0001:x:1', step: 'x', state: 'ANALYZING', time: new Date('2026-10-28T10:00:00.000Z') };

const masker = new Masker();
masker.register('first-half\nsecond-half');
const mask = (text: string): string => masker.mask(text);

test('an error of kind unknown keeps the first 20 lines of its stack in the failure record', () => {
  const error = new TypeError('cannot read the field');
  const failure = failureFromError(INFO, error, mask);
  assert.equal(failure.kind, 'unknown');
  assert.equal(failure.message, 'cannot read the field');
  const lines = (failure.logExcerpt ?? '').split('\n');
  assert.ok(lines.length <= 20);
  assert.match(lines[0] ?? '', /^TypeError: cannot read the field/);
});

test('a value that is not an error is written with String, and an OrchError keeps no stack', () => {
  assert.equal(failureFromError(INFO, 'plain text', mask).message, 'plain text');
  assert.equal(failureFromError(INFO, 42, mask).message, '42');
  assert.equal(failureFromError(INFO, 'plain text', mask).logExcerpt, undefined);
  const known = failureFromError(INFO, new OrchError('transient', 'tracker is busy', { system: 'tracker' }), mask);
  assert.equal(known.kind, 'transient');
  assert.equal(known.logExcerpt, undefined);
});

test('TC-868 the stack of an unknown error is masked before it is cut to 20 lines', () => {
  const error = new TypeError('cannot read the field');
  error.stack = [...Array.from({ length: 19 }, (_, index) => `line ${String(index + 1)}`), 'key first-half', 'second-half rest'].join('\n');
  const lines = (failureFromError(INFO, error, mask).logExcerpt ?? '').split('\n');
  assert.equal(lines.length, 20);
  assert.equal(lines.at(-1), 'key *** rest');
});
