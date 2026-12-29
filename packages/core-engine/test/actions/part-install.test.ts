import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readOutcomes } from '../../src/actions/outcomes.ts';
import { buildSpec } from '../builders.ts';
import type { Harness, HarnessOptions } from './harness.ts';
import { KEY, partOf, setupStory, writeInCheckout } from './part-setup.ts';

const SUB_TASK = `${KEY}-01`;
const IMPLEMENT = { kind: 'run-unit', storyKey: KEY, promptId: 'implement-part', round: 1, partNumber: 1, partCounter: 'gateRounds' } as const;

async function setup(t: TestContext, options: Pick<HarnessOptions, 'signalOf'> = {}): Promise<Harness> {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1)], options);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }]);
  await h.executor.execute([{ kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  return h;
}

test('TC-435 the dependencies of the part checkout are installed before the developer agent', async (t) => {
  const h = await setup(t);
  h.units.queue('implement-part', { summary: 'done', changedFiles: [], notes: [] });
  await h.executor.execute([IMPLEMENT]);
  assert.deepEqual(h.gates.installs.map((request) => [request.repository, request.checkout]), [['github:yourcompany/sample', h.paths.checkoutDir(SUB_TASK)]]);
});

test('TC-435 a failed install does not stop the developer agent', async (t) => {
  const h = await setup(t);
  h.gates.installFailure = () => Promise.reject(new Error('cannot read the checkout'));
  h.units.queue('implement-part', { summary: 'done', changedFiles: [], notes: [] });
  const report = await h.executor.execute([IMPLEMENT]);
  assert.deepEqual(report.failedStories, []);
  assert.equal(h.units.inputs.at(-1)?.promptId, 'implement-part');
});

test('TC-436 gates that a stop ended save no outcome, so they run again', async (t) => {
  const controller = new AbortController();
  const h = await setup(t, { signalOf: () => controller.signal });
  await writeInCheckout(h, SUB_TASK, 'src/a.ts', 'export {};\n');
  h.gates.queue([{ gate: 2, status: 'ERROR', command: 'npm ci', durationMs: 1, excerpt: '', reason: 'stopped', findings: [] }]);
  controller.abort();
  await h.executor.execute([{ kind: 'run-code-gates', storyKey: KEY, part: 1, stage: 'fix', round: 1 }]);
  assert.equal(h.gates.codeRequests[0]?.signal, controller.signal);
  assert.deepEqual(await readOutcomes(h.paths.storyDir(KEY)), []);
});
