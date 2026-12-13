import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { runGit } from '@railhand/core-testkit';
import { saveOutcome } from '../../src/actions/outcomes.ts';
import type { StepFailure } from '../../src/engine/services.ts';
import { buildSpec } from '../builders.ts';
import type { Harness } from './harness.ts';
import { KEY, partOf, setupStory, writeInCheckout } from './part-setup.ts';

const SUB = `${KEY}-01`;
const OK = { summary: 'done', changedFiles: [], notes: [] };
const VARIABLES: Record<string, Record<string, string>> = {
  'implement-part': {},
  'fix-gate': { failedCommand: 'mvn test', logExcerpt: 'x' },
  'fix-findings': { findings: '[]' },
};

/** A part with a checkout that has one added file and one new file, which stand for the work of a run that was cut off. */
async function cutOffPart(t: TestContext): Promise<Harness> {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1)]);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }, { kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  const dir = await writeInCheckout(h, SUB, 'src/Endpoint.kt', 'class Endpoint\n');
  await runGit(['add', 'src/Endpoint.kt'], { cwd: dir });
  await writeInCheckout(h, SUB, 'src/Other.kt', 'class Other\n');
  return h;
}

/** Saves the outcome of the run before: a failure that ended with `outcome`, or a good run when `outcome` is undefined. */
async function saveRunBefore(h: Harness, promptId: string, outcome: string | undefined): Promise<void> {
  const base = { id: `${SUB}:${promptId}:1`, promptId, round: 1, partNumber: 1, step: 'unit' as const };
  if (outcome === undefined) {
    await saveOutcome(h.paths.storyDir(KEY), { ...base, ok: true, result: OK, runDir: '/run', costUsd: 0.1 }, h.clock.now());
    return;
  }
  const failure: StepFailure = { storyKey: KEY, partNumber: 1, unitId: base.id, step: promptId, state: 'CODING', kind: 'agent', message: 'The agent stopped', outcome, runDir: '/run', system: 'agent-run', time: h.clock.now().toISOString() };
  await saveOutcome(h.paths.storyDir(KEY), { ...base, ok: false, failure }, h.clock.now());
}

/** Runs the next round of a prompt and returns the variable `previousRun` of its input. */
async function previousRunOf(h: Harness, promptId: string): Promise<string | undefined> {
  h.units.queue(promptId, OK);
  await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId, round: 2, partNumber: 1, partCounter: 'gateRounds', ref: 'x', variables: VARIABLES[promptId] ?? {} }]);
  return h.units.inputs.at(-1)?.variables.previousRun;
}

test('TC-628 a run that was cut off (stalled, timeout, crashed) gives the next run the status and the changed files of the checkout', async (t) => {
  for (const [promptId, status] of [['implement-part', 'stalled'], ['fix-gate', 'crashed'], ['fix-findings', 'timeout']] as const) {
    const h = await cutOffPart(t);
    await saveRunBefore(h, promptId, status);
    const note = await previousRunOf(h, promptId);
    assert.match(note ?? '', new RegExp(status), promptId);
    assert.match(note ?? '', /A {2}src\/Endpoint\.kt/, promptId);
    assert.match(note ?? '', /\?\? src\/Other\.kt/, promptId);
    assert.match(note ?? '', /src\/Endpoint\.kt +\| +1 \+/, promptId);
    assert.match(note ?? '', /git status --short --untracked-files=all/, promptId);
    assert.match(note ?? '', /git diff --stat HEAD/, promptId);
  }
});

test('TC-628 a failure of another kind, a good run, a failure of another prompt and a first run give no previousRun', async (t) => {
  const failed = await cutOffPart(t);
  await saveRunBefore(failed, 'implement-part', 'failed');
  assert.equal(await previousRunOf(failed, 'implement-part'), undefined);
  const good = await cutOffPart(t);
  await saveRunBefore(good, 'implement-part', undefined);
  assert.equal(await previousRunOf(good, 'implement-part'), undefined);
  const other = await cutOffPart(t);
  await saveRunBefore(other, 'fix-gate', 'stalled');
  assert.equal(await previousRunOf(other, 'implement-part'), undefined);
  const first = await cutOffPart(t);
  assert.equal(await previousRunOf(first, 'implement-part'), undefined);
});

test('TC-628 a checkout with no change is said in the note', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1)]);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }, { kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  await saveRunBefore(h, 'implement-part', 'stalled');
  assert.match((await previousRunOf(h, 'implement-part')) ?? '', /no change/i);
});
