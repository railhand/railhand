import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { buildSpec } from '../builders.ts';
import { outsidePlanMarker, resumedMarker } from '../../src/workflow/part-helpers.ts';
import type { Harness } from './harness.ts';
import { KEY, partOf, setupStory, writeInCheckout } from './part-setup.ts';

const REQUIREMENT = 'Add the folder out/ to .gitignore.';
const PLAN = { plan: '# Plan\n', tasks: [{ id: 'T1', title: 'T1', requirementIds: ['REQ-001'], testCaseIds: ['TC-001'], touches: ['src/a.kt'], dependsOn: [] }] };

/** A part with a plan and a checkout, and a comment of a person on the story. */
async function setupPart(t: TestContext): Promise<Harness> {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'GATES' })]);
  await h.executor.execute([
    { kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() },
    { kind: 'write-plan-files', storyKey: KEY, part: 1, plan: PLAN },
  ]);
  await writeInCheckout(h, `${KEY}-01`, '.git/HEAD', 'ref: refs/heads/main\n');
  h.tracker.addComment(KEY, REQUIREMENT);
  return h;
}

/** Saves the markers that a block and a `resume` of part 1 leave in the record. */
async function resumeAfterBlock(h: Harness, outsidePlan: boolean): Promise<void> {
  const record = await h.record(KEY);
  record.handled.commentIds.push(resumedMarker(record, 1), ...(outsidePlan ? [outsidePlanMarker(KEY, 1)] : []));
  await h.state.save(record);
}

async function runFixAndGates(h: Harness, round: number): Promise<{ story: string | undefined; touches: string[] }> {
  h.units.queue('fix-gate', { summary: 'done', changedFiles: [], notes: [] });
  await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'fix-gate', round, partNumber: 1, variables: { failedCommand: 'Gate 5', logExcerpt: 'touches' } }]);
  await h.executor.execute([{ kind: 'run-code-gates', storyKey: KEY, part: 1, stage: 'fix', round }]);
  const file = h.units.inputs.at(-1)?.contextFiles?.find((entry) => entry.name === 'story-after-resume.md');
  return { story: file !== undefined && 'content' in file ? file.content : undefined, touches: h.gates.codeRequests.at(-1)?.plan.touches ?? [] };
}

test('TC-454 before a resume the fix run has no new story file and Gate 5 has the touches of the plan (AC-408.11)', async (t) => {
  const h = await setupPart(t);
  const run = await runFixAndGates(h, 1);
  assert.equal(run.story, undefined);
  assert.deepEqual(run.touches, ['src/a.kt']);
});

test('TC-454 after the resume of a block for files outside the plan the fix run reads the story again and Gate 5 accepts .gitignore and build files (AC-408.11)', async (t) => {
  const h = await setupPart(t);
  await resumeAfterBlock(h, true);
  const run = await runFixAndGates(h, 2);
  assert.match(run.story ?? '', new RegExp(REQUIREMENT.replaceAll('.', '\\.')));
  assert.equal(run.touches[0], 'src/a.kt');
  for (const pattern of ['**/.gitignore', '**/package.json', '**/pom.xml', '**/build.gradle.kts']) assert.ok(run.touches.includes(pattern), pattern);
});

test('TC-454 after another resume the story is read again and the touches stay as the plan has them (AC-408.11)', async (t) => {
  const h = await setupPart(t);
  await resumeAfterBlock(h, false);
  const run = await runFixAndGates(h, 3);
  assert.match(run.story ?? '', /Add the folder out/);
  assert.deepEqual(run.touches, ['src/a.kt']);
});
