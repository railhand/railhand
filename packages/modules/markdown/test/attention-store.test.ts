import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { expectOrchError } from '@railhand/core-testkit';
import { makeFixture } from './helpers.ts';

const item = { storyKey: 'TASK-0001', kind: 'blocked', title: 'T', action: 'A', where: 'W', created: '2026-10-28T10:00:00Z' };

async function loadFrom(t: Parameters<typeof makeFixture>[0], content: unknown) {
  const fixture = await makeFixture(t);
  const { attention, ctx } = fixture.runtime.env;
  await writeFile(join(ctx.dataDir, 'attention.json'), typeof content === 'string' ? content : JSON.stringify(content));
  return attention;
}

test('TC-1120 the attention store reads a valid file', async (t) => {
  const attention = await loadFrom(t, { schemaVersion: 1, items: [item], problems: [{ path: 'inbox/a.md', reason: 'broken' }] });
  await attention.load();
  assert.deepEqual(attention.items, [item]);
  assert.deepEqual(attention.problems, [{ path: 'inbox/a.md', reason: 'broken' }]);
});

test('TC-1120 the attention store stops with a clear error for a newer schema version (D-20)', async (t) => {
  const attention = await loadFrom(t, { schemaVersion: 2, items: [], problems: [] });
  const error = await expectOrchError(() => attention.load());
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /schemaVersion 2/);
});

test('TC-1120 the attention store starts empty for a broken file or items of a wrong shape', async (t) => {
  for (const content of ['not json', { schemaVersion: 1, items: [{ kind: 'blocked' }], problems: [] }, { items: [] }]) {
    const attention = await loadFrom(t, content);
    await attention.load();
    assert.deepEqual([attention.items, attention.problems], [[], []]);
  }
});
