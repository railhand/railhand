import assert from 'node:assert/strict';
import { parseStoryRecord, type StateStore } from '@railhand/core-api';
import { buildPartRecord, buildStoryRecord } from '../builders.ts';
import { registerContract, type ContractCase, type Factory } from './shared.ts';

/** The checks of the `StateStore` contract (FR-901). */
export function stateStoreContractCases(): ContractCase<StateStore>[] {
  return [
    {
      name: 'load of an unknown key gives undefined',
      async run(store) {
        assert.equal(await store.load('TASK-9999'), undefined);
      },
    },
    {
      name: 'load of a sub-task key gives undefined',
      async run(store) {
        // A sub-task has no record of its own. The engine then searches the parts of the active stories.
        await store.save(buildStoryRecord({ key: 'TASK-0104', parts: [buildPartRecord({ subTaskKey: 'TASK-0104-01' })] }));
        assert.equal(await store.load('TASK-0104-01'), undefined);
        assert.equal(await store.load('TASK-9999-01'), undefined);
      },
    },
    {
      name: 'save then load returns an equal record and the revision grows by one',
      async run(store) {
        const record = buildStoryRecord({ key: 'TASK-0101' });
        const before = record.revision;
        await store.save(record);
        const loaded = await store.load('TASK-0101');
        assert.ok(loaded, 'the saved record must load');
        assert.equal(loaded.revision, before + 1);
        assert.deepEqual({ ...loaded, revision: 0 }, { ...record, revision: 0 });
        assert.ok(!(parseStoryRecord(loaded) instanceof Error), 'the loaded record must pass the schema');
      },
    },
    {
      name: 'a second save of the loaded record grows the revision again',
      async run(store) {
        await store.save(buildStoryRecord({ key: 'TASK-0102', revision: 0 }));
        const first = await store.load('TASK-0102');
        assert.ok(first);
        first.state = 'IMPLEMENTING';
        await store.save(first);
        const second = await store.load('TASK-0102');
        assert.ok(second);
        assert.equal(second.revision, 2);
        assert.equal(second.state, 'IMPLEMENTING');
      },
    },
    {
      name: 'load gives a copy that does not change the stored record',
      async run(store) {
        await store.save(buildStoryRecord({ key: 'TASK-0103' }));
        const loaded = await store.load('TASK-0103');
        assert.ok(loaded);
        loaded.owner = 'someone-else';
        loaded.parts.length = 0;
        const again = await store.load('TASK-0103');
        assert.ok(again);
        assert.equal(again.owner, 'jdoe');
        assert.equal(again.parts.length, 1);
      },
    },
    {
      name: 'listActive lists the stories that are not DONE or CANCELLED',
      async run(store) {
        await store.save(buildStoryRecord({ key: 'TASK-0201', state: 'IMPLEMENTING' }));
        await store.save(buildStoryRecord({ key: 'TASK-0202', state: 'DONE' }));
        await store.save(buildStoryRecord({ key: 'TASK-0203', state: 'CANCELLED' }));
        await store.save(buildStoryRecord({ key: 'TASK-0204', state: 'HUMAN_REVIEW' }));
        const active = await store.listActive();
        assert.deepEqual(active.filter((key) => key.startsWith('TASK-02')).sort(), ['TASK-0201', 'TASK-0204']);
      },
    },
  ];
}

/** Registers the `StateStore` contract tests. */
export function describeStateStoreContract(name: string, factory: Factory<StateStore>): void {
  registerContract(name, factory, stateStoreContractCases());
}
