import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Signal } from '@railhand/core-api';
import { leadToActions } from '../../src/lead/to-actions.ts';
import type { Action } from '../../src/workflow/actions.ts';
import { decide } from '../../src/workflow/decide.ts';
import { statusMark } from '../../src/workflow/status-sync.ts';
import { buildCfg, unitDone } from '../builders.ts';
import { must, NOW } from './helpers.ts';
import { KEY, obsWith, part, partGates, partUnit, report, storyWith, task } from './parts-helpers.ts';

const cfg = buildCfg();
const AT = NOW.toISOString();

/** The part mark of each action: `<kind>:<partKey>`, or `<kind>:story` for an action of the story. */
function marks(actions: readonly Action[]): string[] {
  return actions.map((action) => `${action.kind}:${action.partKey === undefined ? 'story' : String(action.partKey)}`);
}

test('TC-374 each action of a part has partKey, an action of the story has none', () => {
  const parts = [part(1, 'PLANNING'), part(2, 'BLOCKED', { stateBefore: 'CODING' })];
  const record = storyWith('IMPLEMENTING', parts, { due: [{ unit: statusMark(KEY), time: AT }, { unit: statusMark(`${KEY}-02`), time: AT }] });
  assert.deepEqual(marks(decide(record, obsWith({}), cfg, NOW)), ['run-unit:1', 'set-part-state:2', 'set-state:story']);
  const signals: Signal[] = [{ kind: 'resume' }];
  assert.deepEqual(marks(decide(record, obsWith({}, { signals }), cfg, NOW)), ['set-part-state:2', 'set-state:story']);
  const cancel = decide(record, obsWith({}, { signals: [{ kind: 'cancel' }] }), cfg, NOW);
  assert.deepEqual(marks(cancel), ['stop-runs:story', 'remove-checkout:1', 'remove-checkout:2', 'set-part-state:1', 'set-part-state:2', 'set-state:story']);
  assert.equal(must(cancel, 'set-state').afterParts, true);
  const story = decide(storyWith('ANALYZING', []), obsWith({}, { outcomes: [unitDone('analyze-requirements', {})] }), cfg, NOW);
  assert.ok(story.length > 0 && story.every((action) => action.partKey === undefined));
});

test('TC-374 an action of the Team Lead for a part has partKey', () => {
  const failure = { storyKey: KEY, partNumber: 2, unitId: `${KEY}-02:commit-push:1`, step: 'commit-push', state: 'CODING', kind: 'unknown' as const, message: 'x', time: AT };
  const actions = leadToActions([
    { type: 'release', storyKey: KEY, failure },
    { type: 'block', storyKey: KEY, partNumber: 1, rule: 'LEAD-LIMIT', reason: 'x', reportBy: 'template', inputs: {} },
    { type: 'restart', storyKey: KEY, partNumber: 1, unit: `${KEY}-01:implement-part:1`, count: 1 },
    { type: 'wait', storyKey: KEY, unit: `${KEY}:knowledge:1`, until: AT, rule: 'LEAD-TRANSIENT', reason: 'x' },
  ]);
  assert.deepEqual(marks(actions), ['lead:2', 'lead:1', 'lead:1', 'lead:story']);
});

test('TC-750 a Gate 5 conflict names the later part that waits with the failed writes', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'GATES'), part(2, 'GATES')]);
  const conflict = report(5, 'FAILED', { conflicts: [{ path: 'src/x.kt', part: 2 }] });
  const actions = decide(record, obsWith({}, { outcomes: [partGates(1, 'fix', [conflict])] }), cfg, NOW);
  assert.equal(must(actions, 'set-dependencies').partKey, 1);
  assert.deepEqual(must(actions, 'set-dependencies').alsoStops, [2]);
  const moved = actions.find((action) => action.kind === 'set-part-state' && action.part === 2);
  assert.deepEqual([moved?.partKey, moved?.alsoStops], [1, [2]]);
});

test('TC-750 a new dependency of a passed plan names the planned part that waits for it', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'PLAN_REVIEW'), part(2, 'PLANNED')]);
  const plan = (id: string) => ({ plan: '# Plan', tasks: [task(id, { touches: ['src/same.kt'] })] });
  const obs = obsWith({ 1: { number: 1, plan: plan('T1') }, 2: { number: 2, plan: plan('T2') } }, { outcomes: [partUnit(1, 'review-plan', { findings: [], summary: 'ok' })] });
  const dependencies = must(decide(record, obs, cfg, NOW), 'set-dependencies');
  assert.deepEqual(dependencies.edges, [{ from: 1, to: 2 }]);
  assert.deepEqual(dependencies.alsoStops, [2]);
});
