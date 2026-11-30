import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OrchError } from '@railhand/core-api';
import { buildStartRequest } from '@railhand/core-testkit';
import { writeRequest } from '../../src/work/requests.ts';
import { buildPartRecord } from '../builders.ts';
import { buildRecord, makeEngine } from '../engine/helpers.ts';

test('TC-819 only a story in SPEC_REVIEW gets a spec review poll, and a PLANNING story does not', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('SPEC_REVIEW', { key: 'TASK-0001' }));
  await h.addStory(buildRecord('PLANNING', { key: 'TASK-0002', parts: [buildPartRecord({ number: 1, state: 'PLANNING', subTaskKey: 'TASK-0002-01' })] }));
  h.docs.calls.calls.length = 0;
  await h.orch.tick();
  await h.orch.stop();
  assert.deepEqual(h.docs.calls.of('readReview').map((call) => call.args[0]), ['TASK-0001']);
});

test('TC-819 a tick that a request file woke polls the tracker only for a check request', async (t) => {
  const h = await makeEngine(t);
  h.tracker.calls.calls.length = 0;
  await h.orch.tick({ poll: false });
  assert.equal(h.tracker.calls.of('findStarts').length, 0);
  await writeRequest(h.workDir, { schemaVersion: 1, command: 'check', args: [], user: 'jdoe', time: h.clock.now().toISOString() });
  await h.orch.tick({ poll: false });
  assert.equal(h.tracker.calls.of('findStarts').length, 1);
  await h.orch.tick({ poll: false });
  assert.equal(h.tracker.calls.of('findStarts').length, 1);
  await h.orch.stop();
});

test('the option only limits a tick to one story and to the starts of that key', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('SPEC_REVIEW', { key: 'TASK-0001' }));
  await h.addStory(buildRecord('SPEC_REVIEW', { key: 'TASK-0002' }));
  const report = await h.orch.tick({ only: 'TASK-0002' });
  await h.orch.stop();
  assert.deepEqual(report.stories, ['TASK-0002']);
  assert.equal(report.starts, 0);
  h.tracker.addStart(buildStartRequest({ ref: 'TASK-0009', key: 'TASK-0009', title: 'Other' }));
  const none = await h.orch.tick({ only: 'TASK-0002' });
  assert.equal(none.starts, 0);
});

test('signal saves a resume or cancel for the next tick and refuses an unknown key', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('SPEC_REVIEW', { key: 'TASK-0001' }));
  assert.match(await h.orch.signal('cancel', 'TASK-0001'), /cancel of TASK-0001 saved/);
  await assert.rejects(h.orch.signal('resume', 'NOPE-1'), (error: unknown) => error instanceof OrchError && error.details?.exitCode === 2);
  await h.orch.tick();
  await h.orch.settled();
  assert.equal((await h.state.load('TASK-0001'))?.state, 'CANCELLED');
});
