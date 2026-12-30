import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import type { UnitInput } from '../../src/runs/types.ts';
import { buildSpec, gate1, review } from '../builders.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';
import { KEY, partOf, REPO, setupStory } from './part-setup.ts';

const NO_FINDINGS = { findings: [], summary: 'ok' };
const RESULT = { summary: 'done', changedFiles: [], notes: [] };

function planFor(n: number): unknown {
  return { plan: `# Plan ${String(n)}`, tasks: [{ id: 'T1', title: 'Task', requirementIds: [`REQ-00${String(n)}`], testCaseIds: [`TC-00${String(n)}`], touches: [`src/part${String(n)}.kt`], dependsOn: [] }] };
}

function implement(input: UnitInput): unknown {
  const file = join(input.checkout ?? '', 'src', `part${String(input.partNumber)}.kt`);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `class Part${String(input.partNumber)}\n`);
  return RESULT;
}

async function run(h: Harness, until: (record: StoryRecord) => boolean, max = 60): Promise<StoryRecord> {
  for (let index = 0; index < max; index += 1) {
    const record = await h.record(KEY);
    if (until(record)) return record;
    if (h.codeHost !== undefined) {
      for (const part of record.parts) {
        if (part.state === 'HUMAN_REVIEW' && part.pr !== undefined) h.codeHost.setPullRequest(REPO, part.pr.number, { state: 'closed', merged: true });
      }
    }
    await h.tick(KEY);
  }
  throw new Error(`The story did not reach the goal. State: ${(await h.record(KEY)).state}`);
}

function knowledge(h: Harness): void {
  const dir = join(h.paths.repoDir('sample'), 'knowledge');
  mkdirSync(join(dir, 'best-practices'), { recursive: true });
  for (const name of ['profile', 'standards', 'limitations', 'glossary', 'overrides']) writeFileSync(join(dir, `${name}.md`), `# ${name} text\n`);
  writeFileSync(join(dir, 'best-practices', 'kotlin.md'), '# kotlin rules\n');
}

function names(input: UnitInput | undefined): string[] {
  return (input?.contextFiles ?? []).map((file) => file.name).sort();
}

function first(h: Harness, promptId: string, part?: number): UnitInput | undefined {
  return h.units.inputs.find((input) => input.promptId === promptId && (part === undefined || input.partNumber === part));
}

test('part units and gates get the files that the prompts promise (spec, plans, knowledge)', async (t) => {
  const h = await makeHarness(t, { codeHost: true, knowledgeMode: 'current' });
  await h.start(featureStart());
  knowledge(h);
  const record = await h.record(KEY);
  record.state = 'SPEC_REVIEW';
  await h.state.save(record);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }]);
  h.docs.setReview(KEY, 'approved');
  for (const n of [1, 2]) {
    h.units.queue('write-plan', planFor(n));
    h.units.queue('review-plan', NO_FINDINGS);
    h.units.queue('implement-part', implement);
    h.units.queue('write-pr-description', { title: `Part ${String(n)}`, body: `Body of part ${String(n)}.` });
  }
  await run(h, (state) => state.state === 'HUMAN_REVIEW');
  const knowledgeNames = ['knowledge/best-practices/kotlin.md', 'knowledge/glossary.md', 'knowledge/limitations.md', 'knowledge/overrides.md', 'knowledge/profile.md', 'knowledge/standards.md'];
  const specNames = ['spec/01-add-endpoint.md', 'spec/02-add-docs.md', 'spec/index.md'];
  assert.deepEqual(names(first(h, 'write-plan', 2)).filter((name) => name.startsWith('spec/')), specNames);
  const review = first(h, 'review-plan', 1);
  assert.deepEqual(names(review).filter((name) => name.startsWith('knowledge/') || name.startsWith('spec/')), [...knowledgeNames, ...specNames]);
  const pr = first(h, 'write-pr-description', 1);
  assert.ok(knowledgeNames.every((name) => names(pr).includes(name)));
  assert.ok(names(pr).includes('plan.md') && names(pr).includes('tasks.json'));
  const codeGate = h.gates.codeRequests.find((request) => request.stage === 'review');
  const gateNames = (codeGate?.contextFiles ?? []).map((file) => file.name).sort();
  assert.ok(knowledgeNames.every((name) => gateNames.includes(name)), gateNames.join(','));
  assert.ok(gateNames.includes('plan.md'));
});

test('the request of the review stage carries the saved gate-results.md of the earlier stage', async (t) => {
  const h = await makeHarness(t, { codeHost: true });
  await h.start(featureStart());
  const record = await h.record(KEY);
  record.state = 'SPEC_REVIEW';
  await h.state.save(record);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec({ parts: buildSpec().parts.slice(0, 1) }) }]);
  h.docs.setReview(KEY, 'approved');
  h.units.queue('write-plan', planFor(1));
  h.units.queue('review-plan', NO_FINDINGS);
  h.units.queue('implement-part', implement);
  h.units.queue('write-pr-description', { title: 'Part 1', body: 'Body.' });
  await run(h, (state) => state.state === 'HUMAN_REVIEW');
  const stages = h.gates.codeRequests.map((request) => request.stage);
  assert.ok(stages.includes('pre-pr') && stages.includes('review'));
  const review = h.gates.codeRequests.find((request) => request.stage === 'review');
  const earlier = h.gates.codeRequests.find((request) => request.stage === 'pre-pr');
  assert.equal(earlier?.gateResults ?? '', '');
  assert.match(review?.gateResults ?? '', /Gate|gate/u);
  assert.notEqual((review?.gateResults ?? '').trim(), '');
});

test('write-plan of a part gets the plans of the other parts but not its own', async (t) => {
  const h = await setupStory(t, 'PLANNING', [partOf(1, { state: 'DONE' }), partOf(2, { state: 'PLANNING' })]);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }]);
  mkdirSync(h.paths.subTaskDir(KEY, `${KEY}-01`), { recursive: true });
  writeFileSync(join(h.paths.subTaskDir(KEY, `${KEY}-01`), 'plan.md'), '# Plan of part one\n');
  h.units.queue('write-plan', planFor(2));
  h.units.queue('review-plan', NO_FINDINGS);
  await h.tick(KEY);
  const input = first(h, 'write-plan', 2);
  assert.ok(input !== undefined, 'write-plan did not run');
  assert.equal((input.contextFiles ?? []).find((file) => file.name === 'plans/part-01-plan.md')?.content, '# Plan of part one\n');
  assert.ok(!names(input).includes('plans/part-02-plan.md'));
});

test('fix-spec gets the knowledge files that its prompt names', async (t) => {
  const h = await makeHarness(t, { knowledgeMode: 'current' });
  h.units.queue('analyze-requirements', review());
  h.units.queue('write-spec', buildSpec());
  h.units.queue('fix-spec', buildSpec());
  h.gates.queue([gate1('FAILED', [{ id: 'F-1', severity: 'HIGH', ruleId: 'SPEC-1', quote: 'fast', text: 'Vague word', fix: 'Use a number' }])]);
  knowledge(h);
  await h.start(featureStart());
  for (let index = 0; index < 12 && first(h, 'fix-spec') === undefined; index += 1) await h.tick(KEY);
  const input = first(h, 'fix-spec');
  assert.ok(input !== undefined, 'fix-spec did not run');
  assert.ok(names(input).includes('knowledge/limitations.md') && names(input).includes('knowledge/best-practices/kotlin.md'), names(input).join(','));
});

test('Gate 6 of a part gets requirements.md and decisions.md of the story, as its prompt says', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'AI_REVIEW' })]);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }, { kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  writeFileSync(join(h.paths.storyDir(KEY), 'requirements.md'), '# Requirements\n');
  writeFileSync(join(h.paths.storyDir(KEY), 'decisions.md'), '# Decisions\n');
  await h.executor.execute([{ kind: 'run-code-gates', storyKey: KEY, part: 1, stage: 'review', round: 1 }]);
  const files = h.gates.codeRequests.at(-1)?.contextFiles ?? [];
  assert.equal(files.find((file) => file.name === 'requirements.md')?.content, '# Requirements\n');
  assert.equal(files.find((file) => file.name === 'decisions.md')?.content, '# Decisions\n');
});

test('resolve-conflicts gets the knowledge files that its prompt names', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'REBASING', stateBefore: 'PR_REVIEW' })], { knowledgeMode: 'current' });
  knowledge(h);
  await h.executor.execute([{ kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  h.units.queue('resolve-conflicts', RESULT);
  await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'resolve-conflicts', round: 1, partNumber: 1, variables: { conflictedFiles: 'README.md', newCommits: '' } }]);
  const found = names(first(h, 'resolve-conflicts', 1));
  assert.ok(found.includes('knowledge/profile.md') && found.includes('knowledge/limitations.md'), found.join(','));
});
