import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { createKnowledgeUnits } from '../../src/knowledge/units.ts';
import type { UnitRunLike } from '../../src/knowledge/units.ts';
import type { AnalyzeCall } from '../../src/knowledge/types.ts';
import type { UnitInput, UnitResult } from '../../src/runs/types.ts';
import { knowledge, makeRig, REPO, STORY } from './service-helpers.ts';

const NO_LOG = (text: string): string => text.replace(/\n## Change log[\s\S]*$/, '\n');

test('TC-536 analyze-repository receives the configured knowledge file size limit', async (t) => {
  const config = CoreConfigSchema.parse({ knowledge: { maxFileKb: 32 } });
  const rig = await makeRig(t, { config });
  await rig.service.prepare(REPO, STORY);
  const analysis = rig.units.calls.find((entry) => entry.unit === 'analyze');
  assert.equal(analysis?.call.variables.maxFileKb, '32');
});

test('TC-527 the analysis gives the runner a check that names each kind with a problem', async (t) => {
  const rig = await makeRig(t);
  const answers: { good: readonly string[]; noLog: readonly string[]; many: readonly string[] }[] = [];
  rig.units.analyzeQueue = [
    (call) => {
      const check = (call as AnalyzeCall).checkResult;
      assert.ok(check, 'the call has a result check');
      const good = knowledge();
      const noLog = knowledge({ profile: NO_LOG(good.profile) });
      const many = knowledge({ profile: NO_LOG(good.profile), standards: NO_LOG(good.standards), glossary: good.glossary.replace('A term.', 'See https://x.example') });
      answers.push({ good: check(good), noLog: check(noLog), many: check(many) });
      return { ok: true, result: good };
    },
  ];
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'needs-approval');
  assert.equal(rig.units.count('analyze'), 1);
  const [first] = answers;
  assert.ok(first);
  assert.deepEqual(first.good, []);
  assert.deepEqual(first.noLog, ['profile: The file has no section "## Change log"']);
  assert.deepEqual(first.many, [
    'profile: The file has no section "## Change log"',
    'standards: The file has no section "## Change log"',
    'glossary: The file has an http or https link',
  ]);
});

test('TC-527 the knowledge units pass the check of the call to the runner as the extra check of the unit', async () => {
  const seen: UnitInput[] = [];
  const runner: UnitRunLike = {
    run: (input) => {
      seen.push(input);
      const result: UnitResult = { ok: true, unitId: 'u', promptId: 'p', outputSchema: 'repo-knowledge', runDir: '/run', result: knowledge(), costUsd: 0, repaired: false, runs: 1 };
      return Promise.resolve(result);
    },
  };
  const units = createKnowledgeUnits(runner, { baseDirOf: () => '/b' });
  const received: unknown[] = [];
  await units.analyze({ storyKey: 'TASK-0001', repository: 'demo', round: 1, variables: {}, checkResult: (value) => (received.push(value), ['profile: a problem']) });
  const check = seen[0]?.checkResult;
  assert.ok(check);
  assert.deepEqual(check({ profile: 'p' }), ['profile: a problem']);
  assert.deepEqual(received, [{ profile: 'p' }]);
  await units.refresh({ storyKey: 'TASK-0001', repository: 'demo', round: 1, variables: {} });
  assert.equal(seen[1]?.checkResult, undefined);
});
