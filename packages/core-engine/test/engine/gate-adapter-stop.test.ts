import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { outcomesDir } from '../../src/actions/outcomes.ts';
import type { UnitInput, UnitResult } from '../../src/runs/types.ts';
import { KEY, readyRecord } from '../builders.ts';
import { makeEngine } from './helpers.ts';

const SECTIONS = ['API Endpoints', 'Data Models', 'Error Handling', 'Test Scenarios', 'Acceptance Criteria', 'Out of Scope'];
/** A part document that passes the script checks of Gate 1, so `review-spec` runs. */
const PART = SECTIONS.map((name) => `## ${name}\n\nSomething about ${name.toLowerCase()} with 3 items.\n`).join('\n');
const SPEC = { index: '# Index\n', parts: [{ number: 1, title: 'One', slug: 'one', content: PART }] };

test('the stop of the unit of Gate 1 aborts the review-spec run, and no outcome is saved', async (t) => {
  const h = await makeEngine(t);
  // The real gate adapter, and a unit service that only records the input.
  delete h.options.services?.gates;
  const runs: UnitInput[] = [];
  const unitId = `${KEY}:gate-1:1`;
  h.options.services = {
    ...h.options.services,
    units: {
      run: (input: UnitInput): Promise<UnitResult> => {
        runs.push(input);
        // The stop of the process, the kill switch and `cancel` stop the running unit of the gate like this.
        orch.engine.running.stop(unitId);
        return Promise.resolve({ ok: true, unitId: 'u', promptId: input.promptId, outputSchema: 'findings', runDir: '', result: { findings: [], summary: 's' }, costUsd: 0, repaired: false, runs: 1 });
      },
    },
  };
  const orch = await h.restart();
  await h.addStory(readyRecord('SPEC_DRAFTING'));
  orch.engine.running.begin({ id: unitId, storyKey: KEY, agent: true, needs: [] });
  await orch.engine.executor.execute([{ kind: 'run-gates', storyKey: KEY, gate: 1, round: 1, spec: SPEC, sections: ['API Endpoints'], vagueWords: [] }]);
  assert.deepEqual(runs.map((input) => input.promptId), ['review-spec']);
  assert.equal(runs[0]?.signal?.aborted, true, 'the review run has the signal of the unit of the gate');
  assert.deepEqual(await readdir(outcomesDir(h.paths.storyDir(KEY))).catch(() => []), [], 'a stop leaves no outcome, so the gate runs again');
});
