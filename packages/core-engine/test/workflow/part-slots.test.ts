import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PartRecord } from '@railhand/core-api';
import { decideLead } from '../../src/lead/decide.ts';
import type { RunningUnit } from '../../src/lead/types.ts';
import type { Action } from '../../src/workflow/actions.ts';
import { decide } from '../../src/workflow/decide.ts';
import { buildCfg, buildObs } from '../builders.ts';
import { cfgOf, NOW as LEAD_NOW, snapOf, storyOf, unitOf } from '../lead/helpers.ts';
import { findAll, NOW } from './helpers.ts';
import { obsWith, part, storyWith } from './parts-helpers.ts';

// The default of `limits.maxParallelParts` is 1.
const cfg = buildCfg();
const resumePartOne = obsWith({ 1: { number: 1, signals: [{ kind: 'resume' }] } });

/** The parts that get a checkout, so the parts that start or go on to work. */
function checkouts(actions: readonly Action[]): number[] {
  return findAll(actions, 'create-checkout').map((action) => action.part);
}

/** The new state of each part, as `<part>:<state>`. */
function moves(actions: readonly Action[]): string[] {
  return findAll(actions, 'set-part-state').map((action) => `${String(action.part)}:${action.to}`);
}

/** The Team Lead with one story. `running` holds the units that work now, `ready` the part numbers with a unit to start. */
function started(ready: number[], running: number[], blockedParts: number[]): (number | undefined)[] {
  const unitId = (number: number): string => `TASK-0001-0${String(number)}:implement-part:1`;
  const units: RunningUnit[] = running.map((number) => ({ id: unitId(number), storyKey: 'TASK-0001', partNumber: number, agent: true, needs: [] }));
  const snapshot = snapOf({ stories: [storyOf({ blockedParts })], running: units, ready: ready.map((number) => unitOf({ id: unitId(number), partNumber: number })) });
  const actions = decideLead(snapshot, cfgOf({ limits: { maxParallelRuns: 3, maxParallelParts: 1 } }), LEAD_NOW);
  return actions.flatMap((action) => (action.type === 'start' ? [action.unit.partNumber] : []));
}

test('TC-384 a blocked part holds no slot, so an independent part starts coding', () => {
  for (const stateBefore of ['CODING', 'PR_REVIEW'] as const satisfies PartRecord['state'][]) {
    const parts = [part(1, 'BLOCKED', { stateBefore }), part(2, 'PLANNED', { dependsOn: [1] }), part(3, 'PLANNED'), part(4, 'PLANNED')];
    const actions = decide(storyWith('IMPLEMENTING', parts), buildObs(), cfg, NOW);
    // Part 2 waits for the blocked part. Part 3 takes the one slot, so part 4 waits.
    assert.deepEqual(checkouts(actions), [3], stateBefore);
    assert.deepEqual(moves(actions), ['3:CODING'], stateBefore);
  }
});

test('TC-384 a unit of a blocked part that still runs holds the slot until it ends', () => {
  assert.deepEqual(started([2], [1], [1]), []);
  assert.deepEqual(started([2], [], [1]), [2]);
});

test('TC-385 a resume takes the slot back before a new part starts in the same tick', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'BLOCKED', { stateBefore: 'CODING' }), part(2, 'PLANNED')]);
  const actions = decide(record, resumePartOne, cfg, NOW);
  assert.deepEqual(moves(actions), ['1:CODING']);
  assert.deepEqual(checkouts(actions), []);
  // A part that was blocked while it planned needs no slot, so the resume does not keep part 2 back.
  const planning = storyWith('IMPLEMENTING', [part(1, 'BLOCKED', { stateBefore: 'PLANNING' }), part(2, 'PLANNED')]);
  assert.deepEqual(moves(decide(planning, resumePartOne, cfg, NOW)), ['1:PLANNING', '2:CODING']);
});

test('TC-385 a resume with all slots full returns the part, starts no new part and runs the units of one part', () => {
  const full = [part(2, 'CODING'), part(3, 'PLANNED')];
  const record = storyWith('IMPLEMENTING', [part(1, 'BLOCKED', { stateBefore: 'CODING' }), ...full]);
  assert.deepEqual(moves(decide(record, resumePartOne, cfg, NOW)), ['1:CODING']);
  const resumed = decide(storyWith('IMPLEMENTING', [part(1, 'CODING'), ...full]), buildObs(), cfg, NOW);
  assert.deepEqual(moves(resumed), []);
  assert.deepEqual(findAll(resumed, 'run-unit').map((action) => action.partNumber), [1, 2]);
  // The resumed part waits while the unit of part 2 runs, also with free run slots. Then it goes first.
  assert.deepEqual(started([1], [2], []), []);
  assert.deepEqual(started([1, 2], [], []), [1]);
});
