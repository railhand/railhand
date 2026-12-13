import assert from 'node:assert/strict';
import { test } from 'node:test';
import { E2eEnv } from '../harness/env.ts';
import { startFakeLocalModel } from '../harness/fake-local-model-server.ts';
import { driveServe } from '../harness/flow-serve.ts';
import { partOf, readRunLog } from '../harness/story.ts';
import type { LogEvent } from '../harness/story.ts';
import { FEATURE_POLICY } from './policies.ts';

test('TC-2222 a feature story with a local model reaches the human review of part 1, every run has the target and no budget block appears', { timeout: 300_000 }, async (t) => {
  const server = await startFakeLocalModel(t);
  const env = await E2eEnv.create(t, {
    scenario: 'feature-two-parts',
    config: {
      localModel: { provider: 'splash', baseUrl: server.url },
      // A cloud run would be blocked at once: one more unit can cost 5 USD, the limit is 0.01 USD (AC-703.5).
      limits: { maxStoryCostUsd: 0.01 },
      agent: { maxCostUsd: 5 },
      markdown: { pollSeconds: 1 },
      fakeAgent: { localModelApis: ['anthropic-messages'] },
    },
  });
  // The person does not merge, so part 1 waits for the human review. Part 2 waits for part 1, so the story itself stays in IMPLEMENTING.
  const result = await driveServe(env, { policy: { ...FEATURE_POLICY(), merge: false }, until: (record) => partOf(record, 1)?.state === 'HUMAN_REVIEW', timeoutMs: 170_000 });
  assert.equal(result.reached, true, `part 1 must reach the human review, the story is ${result.record?.state ?? 'unknown'}\n${result.exit.stdout.slice(-3000)}`);
  const key = result.key ?? '';
  const events = await readRunLog(env, key);
  const runs = events.filter((event) => event.kind === 'agent-run');
  assert.ok(runs.length > 0, 'the agent ran');
  for (const run of runs) {
    assert.deepEqual(run.localModel, { provider: 'splash', baseUrl: server.url }, `the run ${String(run.unit)} has the local model`);
    assert.equal(run.model, 'local-model-1', `the run ${String(run.unit)} has the model`);
  }
  const text = JSON.stringify(events);
  assert.ok(!text.includes('LEAD-BUDGET'), 'no budget block');
  assert.equal(result.record?.costUsd ?? 0, 0, 'the story cost stays 0');
  const blocked = events.filter((event: LogEvent) => event.kind === 'lead-decision' && String(event.rule).includes('BUDGET'));
  assert.deepEqual(blocked, []);
  // The probe sends one GET request to each path and no other request (AC-218.1).
  assert.deepEqual(
    server.requests.map((request) => `${request.method} ${request.path}`),
    ['GET /health', 'GET /v1/models', 'GET /status'],
  );
  server.assertNoUnmatched();
});
