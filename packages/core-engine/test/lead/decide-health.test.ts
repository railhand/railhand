import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BreakerBook } from '../../src/lead/breaker.ts';
import { decideLead } from '../../src/lead/decide.ts';
import { orderReady } from '../../src/lead/priority.ts';
import { openRecordRefs } from '../../src/lead/records.ts';
import type { FixLoop, LeadAction } from '../../src/lead/types.ts';
import { NOW, after, cfgOf, failureOf, ofType, snapOf, started, storyOf, unitOf } from './helpers.ts';

test('TC-711 an orphan unit restarts after the first and second cut and blocks after the third', () => {
  const unit = unitOf({ orphan: true });
  const cfg = cfgOf();
  const results: string[] = [];
  for (const restarts of [0, 1, 2]) {
    const story = storyOf({ counters: { refinementRounds: 0, specFixRounds: 0, adviceCalls: 0, restarts: restarts === 0 ? {} : { [unit.id]: restarts }, transientRetries: {} } });
    const actions = decideLead(snapOf({ stories: [story], ready: [unit] }), cfg, NOW);
    results.push(ofType(actions, 'block')[0]?.reason.startsWith('restart-limit') === true ? 'block' : ofType(actions, 'restart').length === 1 && started(actions).length === 1 ? 'start' : 'other');
  }
  assert.deepEqual(results, ['start', 'start', 'block']);
});

function loop(counts: number[], fingerprints: string[][] = counts.map(() => [])): FixLoop {
  return { partNumber: 1, counts, fingerprints, open: true };
}

test('TC-713 no progress blocks: counts 4, 4, 4 and a fingerprint that comes back', () => {
  const same = decideLead(snapOf({ stories: [storyOf({ loops: [loop([4, 4, 4])] })] }), cfgOf(), NOW);
  assert.equal(ofType(same, 'block')[0]?.rule, 'LEAD-NO-PROGRESS');
  const back = decideLead(snapOf({ stories: [storyOf({ loops: [loop([3, 2], [['aaaa'], ['aaaa']])] })] }), cfgOf(), NOW);
  assert.equal(ofType(back, 'block')[0]?.rule, 'LEAD-NO-PROGRESS');
  const better = decideLead(snapOf({ stories: [storyOf({ loops: [loop([4, 3, 2])] })] }), cfgOf(), NOW);
  assert.equal(ofType(better, 'block').length, 0);
  const already = decideLead(snapOf({ stories: [storyOf({ loops: [loop([4, 4, 4])], blockedParts: [1] })] }), cfgOf(), NOW);
  assert.equal(ofType(already, 'block').length, 0, 'a part that is blocked or cancelled is not blocked again in each tick');
});

test('TC-714 the story cost blocks before an agent unit starts, and no costReport gives NOT_VERIFIED once', () => {
  const story = storyOf({ costUsd: 41 });
  const over = decideLead(snapOf({ stories: [story], ready: [unitOf()] }), cfgOf(), NOW);
  assert.equal(ofType(over, 'block')[0]?.rule, 'LEAD-BUDGET');
  assert.equal(started(over).length, 0);
  const cfg = cfgOf({}, { costReport: false });
  const first = decideLead(snapOf({ stories: [story], ready: [unitOf()] }), cfg, NOW);
  assert.equal(ofType(first, 'note')[0]?.event, 'budget-not-verified');
  assert.equal(started(first).length, 1);
  const marker = ofType(first, 'note')[0]?.marker ?? '';
  const second = decideLead(snapOf({ stories: [storyOf({ costUsd: 41, markers: [marker] })], ready: [unitOf()] }), cfg, NOW);
  assert.equal(ofType(second, 'note').length, 0);
  assert.equal(started(second).length, 1);
});

test('TC-715 the breaker opens, lets one test unit through after the cooldown, and closes', () => {
  const book = new BreakerBook();
  const cfg = cfgOf({ limits: { maxParallelRuns: 5 } });
  const events: string[] = [];
  const run = (now: Date, extra: Parameters<typeof snapOf>[0]): LeadAction[] => {
    const actions = decideLead(snapOf({ breakers: book.states(), ...extra }), cfg, now);
    for (const action of ofType(actions, 'breaker')) {
      book.apply(action.state);
      if (action.event !== undefined) events.push(action.event);
    }
    return actions;
  };
  const failures = Array.from({ length: 5 }, (_, i) => failureOf({ unitId: `TASK-0001:analyze-requirements:${String(i + 1)}`, kind: 'transient', system: 'tracker', message: 'HTTP 503' }));
  const ready = [unitOf({ needs: ['tracker'] }), unitOf({ id: 'TASK-0001:other:1', needs: ['tracker'] }), unitOf({ id: 'TASK-0001:free:1', needs: [] })];
  const opened = run(NOW, { stories: [storyOf({ failures })], ready });
  assert.deepEqual(events, ['opened']);
  assert.deepEqual(started(opened), ['TASK-0001:free:1']);
  assert.equal(started(run(after(5 * 60_000), { ready })).length, 1);
  const test1 = run(after(10 * 60_000), { ready });
  assert.equal(started(test1).filter((id) => id !== 'TASK-0001:free:1').length, 1);
  run(after(11 * 60_000), { ready, successes: ['tracker'] });
  assert.deepEqual(events, ['opened', 'closed']);
});

test('TC-716 the kill switch stops running units and starts none', () => {
  const running = [{ id: 'a', storyKey: 'TASK-0001', agent: true, needs: [] }, { id: 'b', storyKey: 'TASK-0001', agent: true, needs: [] }];
  const actions = decideLead(snapOf({ running, ready: [unitOf()] }), cfgOf({ killSwitch: true }), NOW);
  assert.equal(ofType(actions, 'stop-run').length, 2);
  assert.equal(started(actions).length, 0);
});

test('TC-726 orderReady puts tier 1 first, then story priority', () => {
  const a = unitOf({ id: 'a', tier: 3, storyPriority: 2 });
  const b = unitOf({ id: 'b', tier: 1, storyPriority: 4 });
  const c = unitOf({ id: 'c', tier: 3, storyPriority: 1 });
  assert.deepEqual(orderReady([a, b, c], NOW, cfgOf()).map((u) => u.id), ['b', 'c', 'a']);
});

test('TC-727 a unit that waited more than 8 hours runs first', () => {
  const old = unitOf({ id: 'old', tier: 6, readySince: after(-9 * 3_600_000).toISOString() });
  const fresh = unitOf({ id: 'fresh', tier: 1 });
  const ordered = orderReady([fresh, old], NOW, cfgOf());
  assert.equal(ordered[0]?.id, 'old');
  const actions = decideLead(snapOf({ ready: [fresh, old] }), cfgOf(), NOW);
  assert.equal(ofType(actions, 'start')[0]?.rule, 'LEAD-STARVATION');
});

test('the free slots and the parts limit are respected, and a unit with a future due time waits', () => {
  const ready = [unitOf({ id: 'u1', partNumber: 1 }), unitOf({ id: 'u2', partNumber: 2 }), unitOf({ id: 'u3' })];
  const one = decideLead(snapOf({ ready }), cfgOf(), NOW);
  assert.deepEqual(started(one), ['u3']);
  const wide = cfgOf({ limits: { maxParallelRuns: 3, maxParallelParts: 1 } });
  assert.deepEqual(started(decideLead(snapOf({ ready }), wide, NOW)), ['u3', 'u1']);
  const due = storyOf({ due: [{ unit: 'u1', time: after(60_000).toISOString() }] });
  assert.deepEqual(started(decideLead(snapOf({ stories: [due], ready }), wide, NOW)), ['u3', 'u2']);
});

test('TC-743 a failure record is closed when the unit ended well', () => {
  const story = storyOf({ openRecords: [{ id: 'F-1', family: 'TASK-0001:fix-spec', time: NOW.toISOString(), status: 'retrying' }], succeeded: [{ family: 'TASK-0001:fix-spec', time: after(1000).toISOString() }] });
  assert.equal(ofType(decideLead(snapOf({ stories: [story] }), cfgOf(), NOW), 'close-record').length, 1);
});

test('TC-736 a record of an action without a unit is closed when a later unit of the story ended well', () => {
  const events = ['lead', 'report-failure', 'accept-start', 'fix-spec:1'].map((unit, index) => ({ kind: 'failure-record', recordId: `F-${String(index)}`, status: 'retrying', unit: `TASK-0001:${unit}`, time: NOW.toISOString() }));
  const closedBy = (time: Date): string[] => {
    const story = storyOf({ openRecords: openRecordRefs(events), succeeded: [{ family: 'TASK-0001:write-spec', time: time.toISOString() }] });
    return ofType(decideLead(snapOf({ stories: [story] }), cfgOf(), NOW), 'close-record').map((action) => action.recordId);
  };
  assert.deepEqual(closedBy(after(1000)), ['F-0', 'F-1', 'F-2'], 'the record of the unit fix-spec needs a unit of its own family');
  assert.deepEqual(closedBy(after(-1000)), []);
});

test('a ready unit of a part that has a running unit does not start', () => {
  const cfg = cfgOf({ limits: { maxParallelRuns: 5, maxParallelParts: 3 } });
  const fix = unitOf({ id: 'TASK-0001-01:fix-findings:1', partNumber: 1 });
  const gates = unitOf({ id: 'TASK-0001-01:gates-fix:1', partNumber: 1, agent: false });
  const other = unitOf({ id: 'TASK-0001-02:implement-part:1', partNumber: 2 });
  const running = [{ id: fix.id, storyKey: 'TASK-0001', partNumber: 1, agent: true, needs: [] }];
  assert.deepEqual(started(decideLead(snapOf({ ready: [gates, other], running }), cfg, NOW)), [other.id]);
  // Two ready units of one part: only the first one starts in one tick.
  assert.deepEqual(started(decideLead(snapOf({ ready: [fix, gates, other] }), cfg, NOW)), [fix.id, other.id]);
});
