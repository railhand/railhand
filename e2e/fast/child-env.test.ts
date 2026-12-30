import assert from 'node:assert/strict';
import { test } from 'node:test';
import { E2eEnv } from '../harness/env.ts';

test('childEnv gives the compile cache folder of the caller to railhand, and no other variable of the caller', async (t) => {
  const env = await E2eEnv.create(t, { scenario: 'failures' });
  const before = process.env.NODE_COMPILE_CACHE;
  t.after(() => {
    if (before === undefined) delete process.env.NODE_COMPILE_CACHE;
    else process.env.NODE_COMPILE_CACHE = before;
    delete process.env.RAILHAND_E2E_OTHER;
  });
  process.env.NODE_COMPILE_CACHE = 'cache-folder';
  process.env.RAILHAND_E2E_OTHER = 'not-for-the-child';
  assert.equal(env.childEnv().NODE_COMPILE_CACHE, 'cache-folder');
  assert.equal(env.childEnv().RAILHAND_E2E_OTHER, undefined);
});
