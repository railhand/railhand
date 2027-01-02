import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildStoryRecord, expectOrchError } from '@railhand/core-testkit';
import { makeFixture, put, read } from './helpers.ts';

test('TC-1107 save then load gives an equal record and status.md has the history table', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  const record = buildStoryRecord({
    key: 'TASK-0001',
    state: 'NEEDS_REFINEMENT',
    history: [
      { time: '2026-10-28T09:00:00Z', to: 'ANALYZING', reason: 'start' },
      { time: '2026-10-28T09:30:00Z', from: 'ANALYZING', to: 'NEEDS_REFINEMENT', reason: 'a | b' },
    ],
  });
  await put(dir, 'stories/TASK-0001/questions/round-02.md', '---\nstatus: open\n---\n');
  await runtime.state.save(record);
  const loaded = await runtime.state.load('TASK-0001');
  assert.deepEqual(loaded, record);
  assert.equal(record.revision, 4);
  const status = await read(dir, 'stories/TASK-0001/status.md');
  assert.match(status, /^state: NEEDS_REFINEMENT$/m);
  assert.match(status, /^waitingFor: jdoe$/m);
  assert.match(status, /^updated: 2026-10-28T10:00:00.000Z$/m);
  assert.match(status, /Who acts next: jdoe: answer the questions in questions\/round-02\.md/);
  assert.match(status, /\| 2026-10-28T09:30:00Z \| ANALYZING \| NEEDS_REFINEMENT \| a \\\| b \|/);
  assert.ok(!status.includes('\r'));
});

test('TC-1107 a hand-broken state.json is a permanent error', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await runtime.state.save(buildStoryRecord({ key: 'TASK-0001' }));
  await writeFile(join(dir, 'stories/TASK-0001/state.json'), '{ not json');
  const json = await expectOrchError(() => runtime.state.load('TASK-0001'));
  assert.equal(json.kind, 'permanent');
  await writeFile(join(dir, 'stories/TASK-0001/state.json'), JSON.stringify({ schemaVersion: 1 }));
  assert.equal((await expectOrchError(() => runtime.state.load('TASK-0001'))).kind, 'permanent');
  await writeFile(join(dir, 'stories/TASK-0001/state.json'), JSON.stringify({ ...buildStoryRecord(), schemaVersion: 2 }));
  assert.equal((await expectOrchError(() => runtime.state.load('TASK-0001'))).kind, 'permanent');
});

test('TC-1107 a key with a path is refused and listActive skips finished stories', async (t) => {
  const { runtime } = await makeFixture(t);
  await expectOrchError(() => runtime.state.load('../evil'));
  await runtime.state.save(buildStoryRecord({ key: 'TASK-0001', state: 'IMPLEMENTING' }));
  await runtime.state.save(buildStoryRecord({ key: 'TASK-0002', state: 'DONE' }));
  assert.deepEqual(await runtime.state.listActive(), ['TASK-0001']);
});

test('TC-382 listActive also gives the key of a story whose state.json cannot be read', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await runtime.state.save(buildStoryRecord({ key: 'TASK-0001', state: 'IMPLEMENTING' }));
  await runtime.state.save(buildStoryRecord({ key: 'TASK-0002', state: 'DONE' }));
  await writeFile(join(dir, 'stories/TASK-0001/state.json'), '{ not json');
  assert.deepEqual(await runtime.state.listActive(), ['TASK-0001']);
});

test('TC-1107 load of a sub-task key gives no record', async (t) => {
  const { runtime } = await makeFixture(t);
  await runtime.state.save(buildStoryRecord({ key: 'TASK-0001' }));
  assert.equal(await runtime.state.load('TASK-0001-01'), undefined);
});

test('TC-1107 an older copy does not undo the file hashes that the tracker wrote', async (t) => {
  const { runtime } = await makeFixture(t);
  const record = buildStoryRecord({ key: 'TASK-0001' });
  await runtime.state.save(record);
  await runtime.state.update('TASK-0001', (stored) => ({ ...stored, handled: { ...stored.handled, fileHashes: { 'story.md': 'new' }, fileMtimes: { 'story.md': 5 } } }));
  await runtime.state.save(record);
  const loaded = await runtime.state.load('TASK-0001');
  assert.ok(loaded);
  assert.equal(loaded.handled.fileHashes['story.md'], 'new');
  assert.equal(loaded.handled.fileMtimes?.['story.md'], 5);
});

test('status.md of a reviewed story names the place of the review result', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await runtime.state.save(buildStoryRecord({ key: 'TASK-0001', state: 'REVIEWED' }));
  const status = await read(dir, 'stories/TASK-0001/status.md');
  assert.match(status, /Who acts next: jdoe: read the review on the pull request or in messages\//);
});
