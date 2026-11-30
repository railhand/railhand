import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JiraBlockSchema } from '../src/config.ts';

test('the Jira label has no white space, because a label with a space is two labels in JQL', () => {
  assert.equal(JiraBlockSchema.safeParse({ label: 'rail hand' }).success, false);
  assert.equal(JiraBlockSchema.safeParse({ label: 'ai\torch' }).success, false);
});

test('a Jira label without white space is accepted and the default is railhand', () => {
  assert.equal(JiraBlockSchema.parse({ label: 'railhand-test' }).label, 'railhand-test');
  assert.equal(JiraBlockSchema.parse({}).label, 'railhand');
});
