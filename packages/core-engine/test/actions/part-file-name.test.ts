import assert from 'node:assert/strict';
import { test } from 'node:test';
import { partFileName } from '../../src/workflow/spec-docs.ts';

test('partFileName gives NN-slug.md for a plain slug', () => {
  assert.equal(partFileName({ number: 3, slug: 'add-api' }), '03-add-api.md');
});

test('partFileName refuses a slug that could leave the spec folder', () => {
  for (const slug of ['x/../../escape', '../escape', '/abs', 'a\\b', '..', '']) {
    assert.throws(() => partFileName({ number: 1, slug }), /slug/i, JSON.stringify(slug));
  }
});
