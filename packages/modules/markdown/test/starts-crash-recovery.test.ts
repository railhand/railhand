import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildStartRequest } from '@railhand/core-testkit';
import { at, makeFixture, openStory, put, read, storyText } from './helpers.ts';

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

test('TC-1102 an empty story folder is not returned by listChanged and has no row in BOARD.md', async (t) => {
  const fixture = await makeFixture(t);
  // What a stop of the process leaves between the making of the folder and the move of the inbox file.
  await mkdir(join(fixture.dir, 'stories/TASK-0001'));
  const key = await openStory(fixture);
  assert.equal(key, 'TASK-0002');
  assert.deepEqual(await fixture.runtime.tracker.listChanged(undefined), [key]);
  const board = await read(fixture.dir, 'BOARD.md');
  assert.match(board, /TASK-0002/);
  assert.doesNotMatch(board, /TASK-0001/);
});

test('a failed move of the inbox file leaves no story folder', async (t) => {
  const removal: { path?: string } = {};
  // The file is removed after it was read, so the move that follows fails on every system.
  const fixture = await makeFixture(t, {}, (parse) => (raw) => {
    const doc = parse(raw);
    if (removal.path !== undefined) rmSync(removal.path, { force: true });
    return doc;
  });
  const path = await put(fixture.dir, 'inbox/story.md', storyText());
  removal.path = path;
  await assert.rejects(fixture.runtime.tracker.acceptStart(buildStartRequest({ ref: path })), { code: 'ENOENT' });
  assert.deepEqual(await readdir(join(fixture.dir, 'stories')), []);
});

test('TC-2010 readIssue gives the repository and the pull request of a story that was taken but not saved', async (t) => {
  const repository = 'https://github.yourcompany.example/yourcompany/demo-service';
  const fixture = await makeFixture(t);
  await put(fixture.dir, 'inbox/story.md', storyText({ repository, pullRequest: `${repository}/pull/7` }));
  // The process stops after `acceptStart`, before the engine saves the first record. The engine then reads the issue.
  const key = await fixture.runtime.tracker.acceptStart(at(await fixture.runtime.tracker.findStarts()));
  const issue = await fixture.runtime.tracker.readIssue(key);
  assert.equal(issue.repository, repository);
  assert.deepEqual(issue.links, [{ url: `${repository}/pull/7`, relation: 'pull request' }]);
});
