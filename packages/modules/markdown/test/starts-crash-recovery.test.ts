import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildStartRequest } from '@railhand/core-testkit';
import { makeFixture, openStory } from './helpers.ts';

test('a story without state.json (a crash after acceptStart) is returned by listChanged', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  assert.deepEqual(await fixture.runtime.tracker.listChanged(undefined), [key]);
});

test('acceptStart with the key of a story that has a folder returns the same key and makes no new folder', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const before = await readdir(join(fixture.dir, 'stories'));
  const again = await fixture.runtime.tracker.acceptStart(buildStartRequest({ key, ref: key }));
  assert.equal(again, key);
  assert.deepEqual(await readdir(join(fixture.dir, 'stories')), before);
});

test('acceptStart with an unknown key that is not an inbox file is still refused', async (t) => {
  const fixture = await makeFixture(t);
  await assert.rejects(fixture.runtime.tracker.acceptStart(buildStartRequest({ key: 'TASK-0777', ref: 'TASK-0777' })), /inbox/);
});
