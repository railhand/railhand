import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSpecFiles } from '@railhand/core-testkit';
import { FakeConfluence } from './fake-confluence.ts';
import { makeDocs } from './confluence.test.ts';

test('TC-1813 the Confluence docs store refuses a part slug that is not a plain name and creates no page', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await makeDocs(t, fake);
  for (const slug of ['x/../../escape', '../x', '/abs', 'a b']) {
    await assert.rejects(docs.publishSpec('PAY-1', buildSpecFiles({ parts: [{ number: 1, title: 'Api', slug, content: 'x' }] })), /slug/i, slug);
  }
  assert.equal(fake.made().length, 0);
});
