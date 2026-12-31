import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildSpecFiles } from '@railhand/core-testkit';
import { makeFixture } from './helpers.ts';

const BAD_SLUGS = ['x/../../../../escape', '../escape', '/tmp/escape', 'a\\..\\escape', '..', 'a b', 'A', ''];

test('TC-1106 publishSpec refuses a slug that is not a plain name and writes nothing outside the spec folder', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  for (const slug of BAD_SLUGS) {
    await assert.rejects(
      runtime.docs.publishSpec('TASK-0001', buildSpecFiles({ parts: [{ number: 1, title: 'Api', slug, content: 'x' }] })),
      (error: unknown) => (error as { kind?: string }).kind === 'permanent' && /slug/i.test((error as Error).message),
      JSON.stringify(slug),
    );
  }
  await assert.rejects(stat(join(dir, 'escape.md')));
  assert.deepEqual((await readdir(join(dir, 'stories/TASK-0001/spec')).catch(() => [])).filter((name) => name !== 'index.md'), []);
});

test('TC-1106 publishSpec still accepts a normal slug', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await runtime.docs.publishSpec('TASK-0001', buildSpecFiles({ parts: [{ number: 1, title: 'Api', slug: 'add-api-2', content: 'x' }] }));
  assert.ok((await stat(join(dir, 'stories/TASK-0001/spec/01-add-api-2.md'))).isFile());
});
