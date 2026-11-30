import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CodeHostEntrySchema } from '../src/config.ts';

const BASE = { id: 'public', type: 'github', auth: { tokenEnv: 'RAILHAND_GITHUB_TOKEN' } };

test('a code host entry without apiUrl is refused, so the core schema and the module schema agree', () => {
  assert.equal(CodeHostEntrySchema.safeParse(BASE).success, false);
});

test('a code host entry with a GitHub API URL is accepted', () => {
  assert.equal(CodeHostEntrySchema.safeParse({ ...BASE, apiUrl: 'https://api.github.com' }).success, true);
  assert.equal(CodeHostEntrySchema.safeParse({ ...BASE, apiUrl: 'https://github.yourcompany.example/api/v3' }).success, true);
});

test('a code host entry with an apiUrl that is not a GitHub API URL is refused', () => {
  assert.equal(CodeHostEntrySchema.safeParse({ ...BASE, apiUrl: 'https://example.com/other' }).success, false);
});
