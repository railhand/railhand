import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import { makeEngine } from '../engine/helpers.ts';
import { FakeUnits } from '../actions/fakes.ts';
import { readyRecord } from '../builders.ts';
import { promptFile } from '../prompts/helpers.ts';
import type { UnitInput, UnitResult } from '../../src/runs/types.ts';
import { makeRunner, runPackFiles, writes, VALID_AGENT_RESULT } from './helpers.ts';
import type { Behavior } from './helpers.ts';

/** What the claude-code module throws for an API error: system is the module ID and the status is in `details`. */
function apiError(status: number): Behavior {
  return () => {
    throw new OrchError('transient', `Claude Code API error ${String(status)}: overloaded`, { system: 'claude-code', details: { status, costUsd: 0.4, turns: 2 } });
  };
}

const FILES = { ...runPackFiles(), 'prompts/analysis/analyze-requirements.md': promptFile('analyze-requirements', { schema: 'agent-result', body: 'Analyze.' }) };

test('the transient error of the agent module keeps its kind, system, status, cost and turns in the unit failure', async (t) => {
  const kit = await makeRunner(t, { behaviors: [apiError(429)], files: FILES });
  const result = await kit.runner.run(kit.input());
  assert.ok(!result.ok);
  assert.deepEqual([result.error.kind, result.error.system, result.error.httpStatus, result.outcome], ['transient', 'claude-code', 429, 'crashed']);
  assert.equal(result.costUsd, 0.4, 'the cost of the failed run is counted');
  const end = (await kit.events()).find((event) => event.kind === 'agent-run-end');
  assert.equal(end?.turns, 2);
});

test('a crash that is not an OrchError stays kind agent with the system agent-run', async (t) => {
  const kit = await makeRunner(t, { behaviors: [() => Promise.reject(new Error('spawn failed'))], files: FILES });
  const result = await kit.runner.run(kit.input());
  assert.ok(!result.ok);
  assert.deepEqual([result.error.kind, result.error.system, result.error.httpStatus], ['agent', 'agent-run', undefined]);
});

test('through the tick: an HTTP 429 of the agent module is a transient wait, the cost counts, and the advisor is not asked', async (t) => {
  const kit = await makeRunner(t, { behaviors: [apiError(429), writes(VALID_AGENT_RESULT)], files: FILES });
  class RunnerUnits extends FakeUnits {
    override run(input: UnitInput): Promise<UnitResult> {
      return kit.runner.run(input);
    }
  }
  const h = await makeEngine(t, { units: new RunnerUnits(), config: { modules: { agent: 'claude-code' } } });
  await h.addStory(readyRecord('ANALYZING'));
  await h.orch.tick();
  await h.orch.finish();
  const record = await h.state.load('TASK-0001');
  assert.ok(record);
  assert.deepEqual(record.decisions.map((decision) => [decision.rule, decision.action]), [['LEAD-TRANSIENT', 'wait']]);
  assert.equal(record.costUsd, 0.4, 'the story cost has the failed run');
  assert.equal(record.due.length, 1);
  assert.equal(h.advisor.calls.of().length, 0);
  assert.equal(record.counters.adviceCalls, 0);
  assert.equal(record.state, 'ANALYZING');
  await h.orch.stop();
});

test('through the tick: the unit waits and the same story starts it again after the wait', async (t) => {
  const kit = await makeRunner(t, { behaviors: [apiError(503), writes(VALID_AGENT_RESULT)], files: FILES });
  const seen: string[] = [];
  class RunnerUnits extends FakeUnits {
    override run(input: UnitInput): Promise<UnitResult> {
      seen.push(`${input.promptId}:${String(input.round)}`);
      return kit.runner.run(input);
    }
  }
  const h = await makeEngine(t, { units: new RunnerUnits() });
  await h.addStory(readyRecord('ANALYZING'));
  await h.orch.tick();
  await h.orch.finish();
  h.clock.advance(5000);
  await h.orch.tick({ poll: false });
  await h.orch.finish();
  assert.deepEqual(seen, ['analyze-requirements:1'], 'it does not start again while the wait runs');
  h.clock.advance(60_000);
  await h.orch.tick({ poll: false });
  await h.orch.finish();
  assert.deepEqual(seen.slice(0, 2), ['analyze-requirements:1', 'analyze-requirements:2']);
  await h.orch.stop();
});
