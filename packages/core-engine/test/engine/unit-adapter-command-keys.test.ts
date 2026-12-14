import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { StateStore } from '@railhand/core-api';
import { FakeStateStore } from '@railhand/core-testkit';
import { createUnitService, RunningUnits } from '../../src/engine/unit-adapter.ts';
import { FakeUnits } from '../actions/fakes.ts';

/** A state store like the one of the `markdown` tracker: a key that is not a story key is a permanent error. */
class StrictStateStore extends FakeStateStore {
  loaded: string[] = [];
  override load: StateStore['load'] = (key) => {
    this.loaded.push(key);
    if (!/^[A-Z]+-\d{4}(?:-\d{2})?$/.test(key)) return Promise.reject(new Error(`"${key}" is not a story key like TASK-0001`));
    return super.load(key);
  };
}

const INPUT = { round: 1, variables: { spec: 's', findings: 'f' }, baseDir: '/x' };

test('TC-528 the units of knowledge refresh and best-practices update never load a story record', async () => {
  for (const storyKey of ['knowledge-node-mini-smoke', 'best-practices-javascript']) {
    const state = new StrictStateStore();
    const units = new FakeUnits();
    units.queue('fix-spec', {}, {});
    const service = createUnitService(units, state, new RunningUnits());
    const result = await service.run({ ...INPUT, storyKey, promptId: 'fix-spec' });
    assert.ok(result.ok);
    assert.deepEqual(state.loaded, []);
    assert.equal(units.inputs[0]?.storyKey, storyKey);
  }
});

test('TC-528 the unit of a story still loads its record, and an error of the state store is not hidden', async () => {
  const state = new StrictStateStore();
  const units = new FakeUnits();
  units.queue('fix-spec', {}, {});
  const service = createUnitService(units, state, new RunningUnits());
  await service.run({ ...INPUT, storyKey: 'TASK-0001', promptId: 'fix-spec' });
  assert.deepEqual(state.loaded, ['TASK-0001']);
  await assert.rejects(service.run({ ...INPUT, storyKey: 'not-a-key', promptId: 'fix-spec' }), /is not a story key/);
});
