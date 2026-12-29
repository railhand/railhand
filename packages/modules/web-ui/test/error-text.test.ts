import assert from 'node:assert/strict';
import { test } from 'node:test';
import { userMessage } from '../src/api.ts';

const CUT_SECRET = 'tok-3f9a1c7e5b2d8a4f';
const mask = (text: string): string => text.replaceAll(CUT_SECRET, '***');

test('TC-868 the error text of an action is masked before it is cut', () => {
  const text = userMessage(new Error(`${'x'.repeat(290)} ${CUT_SECRET}`), mask);
  assert.ok(!text.includes('tok-3'), text);
  assert.equal(userMessage(new Error(`refused ${CUT_SECRET}`), mask), 'refused ***');
});
