import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import { fixedClock } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { toReport } from '../../src/engine/gate-adapter.ts';
import { runGates } from '../../src/gates/runner.ts';
import { runGate1 } from '../../src/gates/spec-gates.ts';
import type { ReviewRunner } from '../../src/gates/types.ts';
import { at, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

/** A review run that the agent refused with HTTP 429. */
const rateLimited: ReviewRunner = {
  run: (unit) =>
    Promise.resolve({
      ok: false,
      unitId: `AB-1:${unit.promptId}:1`,
      promptId: unit.promptId,
      runDir: join(tmpdir(), 'run'),
      error: new OrchError('transient', 'HTTP 429', { system: 'claude-code', httpStatus: 429, retryAfterMs: 30_000 }),
      outcome: 'failed',
      costUsd: 0,
      runs: 1,
    }),
};

const FACTS = { system: 'claude-code', httpStatus: 429, retryAfterMs: 30_000, outcome: 'failed', runDir: join(tmpdir(), 'run') };

const SPEC = {
  index: '# Index\n',
  parts: [{ number: 1, title: 'One', slug: 'one', content: ['API Endpoints', 'Data Models', 'Error Handling', 'Test Scenarios', 'Acceptance Criteria', 'Out of Scope'].map((name) => `## ${name}\n\nNot applicable: nothing for ${name}.\n`).join('\n') }],
};

test('TC-740 a failed review run of Gate 1 keeps the kind, the system and the wait of the agent error', async () => {
  const settings = CoreConfigSchema.parse({}).gates.spec;
  const input = { storyKey: 'AB-1', round: 1, baseDir: join(tmpdir(), 'x'), files: SPEC, kind: 'feature' as const, decisions: '', settings, repoKnowledge: '' };
  const report = toReport(await runGate1(input, rateLimited, fixedClock('2026-01-01T00:00:00Z')));
  assert.deepEqual([report.status, report.errorKind, report.errorFacts], ['ERROR', 'transient', FACTS]);
});

test('TC-740 a failed review run of Gate 6 keeps the kind, the system and the wait of the agent error', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'src/B.kt': 'class B\n' });
  const results = await runGates(await gateInput(t, repo, { gates: [6] }), gateDeps({ agents: rateLimited }));
  const report = toReport(at(results, 0));
  assert.deepEqual([report.status, report.errorKind, report.errorFacts], ['ERROR', 'transient', FACTS]);
});
