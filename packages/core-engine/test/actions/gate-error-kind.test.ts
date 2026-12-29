import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readOutcomes } from '../../src/actions/outcomes.ts';
import type { GateReport } from '../../src/engine/services.ts';
import { buildSpec } from '../builders.ts';
import { KEY, partOf, setupStory, writeInCheckout } from './part-setup.ts';

const report = (gate: 2 | 3, errorKind: 'transient' | 'permanent'): GateReport => ({ gate, status: 'ERROR', errorKind, command: '', durationMs: 1, excerpt: '', reason: `${errorKind} reason`, findings: [] });

test('TC-402 a permanent gate error reaches the Team Lead as permanent, also next to a transient one', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1)]);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }]);
  await writeInCheckout(h, `${KEY}-01`, 'src/a.ts', 'export {};\n');
  h.gates.queue([report(2, 'transient'), report(3, 'permanent')]);
  await h.executor.execute([{ kind: 'run-code-gates', storyKey: KEY, part: 1, stage: 'fix', round: 1 }]);
  const outcome = (await readOutcomes(h.paths.storyDir(KEY))).at(-1);
  assert.ok(outcome !== undefined && !outcome.ok && outcome.step === 'gates');
  assert.deepEqual([outcome.failure.kind, outcome.failure.message], ['permanent', 'permanent reason']);
  assert.deepEqual(h.failures.failures.map((failure) => failure.kind), ['permanent']);
});
