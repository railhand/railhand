import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { OrchError } from '@railhand/core-api';
import { FakeDocsStore, FakeIssueTracker, FakeNotifier, FakeStateStore, buildStartRequest, fixedClock, tempDir } from '@railhand/core-testkit';
import { ActionExecutor } from '../../src/actions/executor.ts';
import { BreakerBook } from '../../src/lead/breaker.ts';
import { decideLead } from '../../src/lead/decide.ts';
import { leadStoryOf } from '../../src/lead/snapshot.ts';
import { LeadFailureSink } from '../../src/lead/sink.ts';
import { leadToActions } from '../../src/lead/to-actions.ts';
import type { LeadRuntime } from '../../src/lead/runtime.ts';
import { Masker } from '../../src/log/mask.ts';
import { RunLog, readRunLog } from '../../src/log/run-log.ts';
import { workPaths } from '../../src/work/layout.ts';
import type { Action } from '../../src/workflow/actions.ts';
import { buildRecord } from '../builders.ts';
import { cfgOf, snapOf } from '../lead/helpers.ts';
import { FakeGates, FakeKnowledge, FakeUnits } from './fakes.ts';

const KEY = 'TASK-0001';
const MESSAGE_MARKER = `railhand:${KEY}:m`;
const MESSAGE: Action = { kind: 'post-message', storyKey: KEY, message: { marker: MESSAGE_MARKER, body: 'x' }, idempotencyKey: 'k-1' };

/** The executor, the real failure sink and a tracker that fails with HTTP 503 while `down` is true. */
async function setup(t: TestContext, config: Record<string, unknown> = {}) {
  const workDir = await tempDir(t);
  const paths = workPaths(workDir);
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  const masker = new Masker();
  const state = new FakeStateStore();
  await state.save(buildRecord('IMPLEMENTING'));
  const tracker = new FakeIssueTracker({ clock, starts: [] });
  await tracker.acceptStart(buildStartRequest({ key: KEY, owner: 'jdoe' }));
  const flags = { down: true, calls: 0 };
  const original = tracker.postMessage.bind(tracker);
  tracker.postMessage = (issueKey, message) => {
    if (message.marker !== MESSAGE_MARKER) return original(issueKey, message);
    flags.calls += 1;
    return flags.down ? Promise.reject(new OrchError('transient', 'HTTP 503 from the tracker', { system: 'atlassian', httpStatus: 503 })) : Promise.resolve({ id: 'c-1' });
  };
  const sink = new LeadFailureSink();
  const breakers = new BreakerBook();
  const cfg = cfgOf(config);
  const processLog = new RunLog(paths.processLog, { clock, masker });
  const lead: LeadRuntime = { cfg, advisor: { id: 'agent', advise: () => Promise.reject(new Error('no advisor')) }, processLog, mask: (text) => masker.mask(text), beginAdvice: () => ({ signal: new AbortController().signal, end: () => undefined }), stopRun: () => undefined, breakers, recipients: [{ id: 'jdoe', name: 'jdoe' }], place: { mode: 'local', tracker: 'atlassian' } };
  const runLog = (key: string): RunLog => new RunLog(paths.runLog(key), { clock, masker });
  const executor = new ActionExecutor({ tracker, docs: new FakeDocsStore(), notifier: new FakeNotifier() }, { units: new FakeUnits(), gates: new FakeGates(), knowledge: new FakeKnowledge(), failures: sink }, state, runLog, clock, { workDir, lead });
  /** One Team Lead tick: the failures of the sink, the saved record and the run log give the decisions. */
  const leadTick = async () => {
    const record = await state.load(KEY);
    assert.ok(record);
    const story = leadStoryOf(record, { outcomes: [], pending: [], extraFailures: sink.drain(), events: await readRunLog(paths.runLog(KEY)) });
    const actions = decideLead(snapOf({ stories: [story], breakers: breakers.states(), successes: breakers.takeSuccesses() }), cfg, clock.now());
    await executor.execute(leadToActions(actions));
    return actions;
  };
  const record = async () => {
    const found = await state.load(KEY);
    assert.ok(found);
    return found;
  };
  return { clock, executor, sink, flags, leadTick, record, breakers, paths, state };
}

test('a failed instant write waits for the time that the Team Lead saved and does not run on every tick', async (t) => {
  const h = await setup(t);
  const first = await h.executor.execute([MESSAGE]);
  assert.deepEqual(first.failedStories, [KEY]);
  assert.equal(h.flags.calls, 1);
  const pending = h.sink.pending();
  assert.deepEqual(pending.map((failure) => [failure.unitId, failure.system, failure.kind, failure.httpStatus]), [[`${KEY}:post-message:1`, 'tracker', 'transient', 503]]);
  const actions = await h.leadTick();
  assert.equal(actions.find((action) => action.type === 'resolve')?.type, 'resolve');
  const saved = await h.record();
  assert.deepEqual(saved.decisions.map((decision) => [decision.unit, decision.rule, decision.action]), [[`${KEY}:post-message:1`, 'LEAD-TRANSIENT', 'wait']]);
  assert.equal(saved.due[0]?.unit, `${KEY}:post-message:1`);
  h.clock.advance(1000);
  const within = await h.executor.execute([MESSAGE]);
  assert.equal(h.flags.calls, 1, 'the tracker is not called while the wait runs');
  assert.equal(within.executed, 0);
  assert.equal(within.skipped, 1);
  assert.deepEqual(h.sink.pending(), []);
  h.clock.advance(11_000);
  h.flags.down = false;
  const done = await h.executor.execute([MESSAGE]);
  assert.equal(done.executed, 1);
  assert.equal(h.flags.calls, 2);
  const after = await h.record();
  assert.deepEqual(after.due, [], 'the used wait is removed');
  assert.deepEqual(after.counters.transientRetries, {}, 'the count of transient retries ends with the success');
  assert.ok(after.handled.commentIds.includes(`${KEY}:post-message:1`));
  const records = (await readRunLog(h.paths.runLog(KEY))).filter((event) => event.kind === 'failure-record').map((event) => event.status);
  assert.deepEqual(records, ['waiting', 'retrying', 'resolved']);
});

test('a success also ends the count of a family whose decisions are no longer in the record', async (t) => {
  const h = await setup(t);
  h.flags.down = false;
  const saved = await h.record();
  saved.counters.transientRetries[`${KEY}:post-message`] = 2;
  saved.counters.transientRetries[`${KEY}:other-action`] = 1;
  await h.state.save(saved);
  await h.executor.execute([MESSAGE]);
  assert.deepEqual((await h.record()).counters.transientRetries, { [`${KEY}:other-action`]: 1 });
});

test('each failed try has its own ID, so the transient retry limit is reached and the story is blocked', async (t) => {
  const h = await setup(t, { teamLead: { maxTransientRetries: 2 } });
  const units: string[] = [];
  const rules: string[] = [];
  for (let index = 0; index < 3; index += 1) {
    await h.executor.execute([MESSAGE]);
    units.push(...h.sink.pending().map((failure) => failure.unitId));
    await h.leadTick();
    rules.push((await h.record()).decisions.at(-1)?.rule ?? '');
    h.clock.advance(10 * 60_000);
  }
  assert.deepEqual(units, [`${KEY}:post-message:1`, `${KEY}:post-message:2`, `${KEY}:post-message:3`]);
  assert.deepEqual(rules, ['LEAD-TRANSIENT', 'LEAD-TRANSIENT', 'LEAD-TRANSIENT-LIMIT']);
  assert.equal((await h.record()).state, 'BLOCKED');
  assert.equal(h.flags.calls, 3, 'no write after the block');
});

test('an open breaker of the system stops the instant writes of that system, and a success closes a half-open breaker', async (t) => {
  const h = await setup(t);
  h.breakers.apply({ system: 'tracker', failures: 5, status: 'open', since: h.clock.now().toISOString() });
  const held = await h.executor.execute([MESSAGE]);
  assert.equal(h.flags.calls, 0);
  assert.equal(held.skipped, 1);
  h.breakers.apply({ system: 'tracker', failures: 5, status: 'half-open' });
  h.flags.down = false;
  await h.executor.execute([MESSAGE]);
  assert.equal(h.flags.calls, 1);
  const actions = await h.leadTick();
  const breaker = actions.find((action) => action.type === 'breaker');
  assert.equal(breaker?.type === 'breaker' ? breaker.state.status : undefined, 'closed');
});

test('a failed action that the Team Lead does not decide on waits longer each time before it runs again', async (t) => {
  const h = await setup(t);
  // The Team Lead decides no failure of a blocked story, so nothing would hold the next try.
  await h.state.save({ ...(await h.record()), state: 'BLOCKED', stateBefore: 'IMPLEMENTING' });
  const run = async (): Promise<number> => {
    await h.executor.execute([MESSAGE]);
    return h.flags.calls;
  };
  assert.equal(await run(), 1);
  assert.equal(await run(), 1, 'not again at once');
  h.clock.advance(10_000);
  assert.equal(await run(), 2);
  h.clock.advance(10_000);
  assert.equal(await run(), 2, 'the second wait is longer');
  h.clock.advance(10_000);
  h.flags.down = false;
  assert.equal(await run(), 3);
  h.flags.down = true;
  assert.equal(await run(), 4, 'a success ends the waits');
});
