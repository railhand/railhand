import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import { failureFromError } from '../../src/actions/failures.ts';

const INFO = { storyKey: 'TASK-0001', unitId: 'TASK-0001:x:1', step: 'x', state: 'ANALYZING', time: new Date('2026-10-28T10:00:00.000Z') };

test('an error of kind unknown keeps the first 20 lines of its stack in the failure record', () => {
  const error = new TypeError('cannot read the field');
  const failure = failureFromError(INFO, error);
  assert.equal(failure.kind, 'unknown');
  assert.equal(failure.message, 'cannot read the field');
  const lines = (failure.logExcerpt ?? '').split('\n');
  assert.ok(lines.length <= 20);
  assert.match(lines[0] ?? '', /^TypeError: cannot read the field/);
});

test('a value that is not an error is written with String, and an OrchError keeps no stack', () => {
  assert.equal(failureFromError(INFO, 'plain text').message, 'plain text');
  assert.equal(failureFromError(INFO, 42).message, '42');
  assert.equal(failureFromError(INFO, 'plain text').logExcerpt, undefined);
  const known = failureFromError(INFO, new OrchError('transient', 'tracker is busy', { system: 'tracker' }));
  assert.equal(known.kind, 'transient');
  assert.equal(known.logExcerpt, undefined);
});
