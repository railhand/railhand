import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { OrchError } from '@railhand/core-api';
import type { StoryRecord } from '@railhand/core-api';
import { FakeDocsStore, FakeIssueTracker, FakeNotifier, FakeStateStore, buildStartRequest, fixedClock, tempDir } from '@railhand/core-testkit';
import { ActionExecutor } from '../../src/actions/executor.ts';
import { LeadFailureSink } from '../../src/lead/sink.ts';
import { RunLog } from '../../src/log/run-log.ts';
import { Masker } from '../../src/log/mask.ts';
import { workPaths } from '../../src/work/layout.ts';
import type { Action } from '../../src/workflow/actions.ts';
import { decide } from '../../src/workflow/decide.ts';
import { buildCfg } from '../builders.ts';
import { KEY, obsWith, part, partGates, report, storyWith } from '../workflow/parts-helpers.ts';
import { FakeGates, FakeKnowledge, FakeUnits } from './fakes.ts';

const cfg = buildCfg();

/** The executor with a tracker that refuses the writes of the issues in `down`, and the real failure sink. */
async function setup(t: TestContext, record: StoryRecord) {
  const workDir = await tempDir(t);
  const paths = workPaths(workDir);
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  const masker = new Masker();
  const state = new FakeStateStore();
  await state.save(record);
  const tracker = new FakeIssueTracker({ clock, starts: [] });
  await tracker.acceptStart(buildStartRequest({ key: KEY, owner: 'jdoe' }));
  const down = new Set<string>();
  const written: string[] = [];
  const guard = (issueKey: string, what: string): Promise<void> => {
    if (down.has(issueKey)) return Promise.reject(new OrchError('transient', 'HTTP 503 from the tracker', { system: 'atlassian', httpStatus: 503 }));
    written.push(`${what}:${issueKey}`);
    return Promise.resolve();
  };
  tracker.setStatus = async (issueKey, status) => {
    await guard(issueKey, status);
    return { status };
  };
  tracker.setBlockedBy = (issueKey) => guard(issueKey, 'blocked-by');
  tracker.postMessage = async (issueKey) => {
    await guard(issueKey, 'message');
    return { id: 'c-1' };
  };
  const sink = new LeadFailureSink();
  const runLog = (key: string): RunLog => new RunLog(paths.runLog(key), { clock, masker });
  const executor = new ActionExecutor({ tracker, docs: new FakeDocsStore(), notifier: new FakeNotifier() }, { units: new FakeUnits(), gates: new FakeGates(), knowledge: new FakeKnowledge(), failures: sink }, state, runLog, clock, { workDir });
  const load = async (): Promise<StoryRecord> => {
    const found = await state.load(KEY);
    assert.ok(found);
    return found;
  };
  return { executor, clock, sink, down, written, load, state };
}

const twoParts = (): StoryRecord => storyWith('IMPLEMENTING', [part(1, 'CODING'), part(2, 'CODING')]);

function move(number: number): Action {
  return { kind: 'set-part-state', partKey: number, storyKey: KEY, part: number, to: 'GATES', reason: 'coding ended', idempotencyKey: `move-${String(number)}` };
}

function message(issueKey: string, partKey?: number): Action {
  return { kind: 'post-message', storyKey: KEY, issueKey, message: { marker: `m-${issueKey}`, body: 'x' }, idempotencyKey: `m-${issueKey}`, ...(partKey === undefined ? {} : { partKey }) };
}

test('TC-375 a failed action of a part skips the later actions of that part only', async (t) => {
  const h = await setup(t, twoParts());
  h.down.add(`${KEY}-01`);
  const done = await h.executor.execute([move(1), message(`${KEY}-01`, 1), move(2), message(`${KEY}-02`, 2), message(KEY)]);
  assert.deepEqual(h.written, [`GATES:${KEY}-02`, `message:${KEY}-02`, `message:${KEY}`]);
  assert.deepEqual([done.executed, done.skipped, done.failedStories], [3, 1, [KEY]]);
  assert.deepEqual([done.stopped.stopsPart(KEY, 1), done.stopped.stopsPart(KEY, 2), done.stopped.stopsPart(KEY)], [true, false, false]);
});

test('TC-377 a failed part action without a part field is a failure of its part, and its wait holds that part only', async (t) => {
  const h = await setup(t, twoParts());
  h.down.add(`${KEY}-01`);
  await h.executor.execute([message(`${KEY}-01`, 1)]);
  const pending = h.sink.pending().map((failure) => [failure.unitId, failure.partNumber, failure.state]);
  assert.deepEqual(pending, [[`${KEY}-01:post-message:1`, 1, 'CODING']]);
  await h.state.save({ ...(await h.load()), due: [{ unit: `${KEY}-01:post-message:1`, time: '2026-10-28T10:30:00.000Z' }] });
  const done = await h.executor.execute([message(`${KEY}-01`, 1), message(`${KEY}-02`, 2)]);
  assert.deepEqual(h.written, [`message:${KEY}-02`]);
  assert.deepEqual([done.executed, done.skipped], [1, 1]);
});

test('TC-750 a failed dependency write of a Gate 5 conflict also stops the part that moves back', async (t) => {
  const record = storyWith('IMPLEMENTING', [part(1, 'GATES'), part(2, 'GATES')]);
  const h = await setup(t, record);
  h.down.add(`${KEY}-02`);
  const conflict = report(5, 'FAILED', { conflicts: [{ path: 'src/x.kt', part: 2 }] });
  const actions = decide(record, obsWith({}, { outcomes: [partGates(1, 'fix', [conflict])] }), cfg, h.clock.now());
  const done = await h.executor.execute([...actions, message(`${KEY}-02`, 2)]);
  assert.deepEqual([done.stopped.stopsPart(KEY, 1), done.stopped.stopsPart(KEY, 2)], [true, true]);
  assert.equal((await h.load()).parts[1]?.state, 'GATES', 'part 2 does not move before the link is in the tracker');
  assert.deepEqual(h.written, []);
});

test('TC-751 a failed action of the story stops all parts', async (t) => {
  const h = await setup(t, twoParts());
  h.down.add(KEY);
  const done = await h.executor.execute([message(KEY), move(1), move(2)]);
  assert.deepEqual([done.executed, done.skipped, h.written], [0, 2, []]);
  assert.deepEqual([done.stopped.stopsPart(KEY, 1), done.stopped.stopsPart(KEY, 2), done.stopped.stopsPart(KEY)], [true, true, true]);
});

test('TC-752 a cancel with a failed part cancels the other parts, and the story waits for all of them', async (t) => {
  const h = await setup(t, twoParts());
  h.down.add(`${KEY}-01`);
  const cancel = async (): Promise<void> => {
    await h.executor.execute(decide(await h.load(), obsWith({}, { signals: [{ kind: 'cancel' }] }), cfg, h.clock.now()));
  };
  await cancel();
  const first = await h.load();
  assert.deepEqual([first.state, first.parts[1]?.state], ['IMPLEMENTING', 'CANCELLED']);
  h.down.clear();
  h.clock.advance(3_600_000);
  await cancel();
  const last = await h.load();
  assert.deepEqual([last.state, last.parts.map((entry) => entry.state)], ['CANCELLED', ['CANCELLED', 'CANCELLED']]);
});
