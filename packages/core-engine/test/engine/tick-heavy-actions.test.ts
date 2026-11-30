import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RepoRef } from '@railhand/core-api';
import { buildPartRecord } from '../builders.ts';
import { buildRecord, makeEngine } from './helpers.ts';
import type { EngineHarness } from './helpers.ts';

const KEY = 'TASK-0001';
const REBASE = { kind: 'rebase' as const, storyKey: KEY, part: 1, step: 'check' as const, round: 1 };
const COMMIT = { kind: 'commit-push' as const, storyKey: KEY, part: 1, push: false, commit: { type: 'feat' as const, title: 'x', unitId: `${KEY}-01:implement-part:1` }, idempotencyKey: 'c1' };

async function setup(t: Parameters<typeof makeEngine>[0], config: Record<string, unknown> = {}): Promise<{ h: EngineHarness; reads: () => number }> {
  const h = await makeEngine(t, { config });
  await h.addStory(buildRecord('IMPLEMENTING', { repository: 'github:yourcompany/sample', parts: [buildPartRecord({ number: 1, state: 'REBASING', stateBefore: 'PR_REVIEW', subTaskKey: `${KEY}-01` })] }));
  let count = 0;
  const original = h.host.repoInfo.bind(h.host);
  h.host.repoInfo = (repo: RepoRef) => {
    count += 1;
    return original(repo);
  };
  return { h, reads: () => count };
}

test('the kill switch holds the git work of the tick: rebase, commit-push, review-read and review-gates do not start', async (t) => {
  const { h, reads } = await setup(t);
  h.orch.engine.leadCfg.killSwitch = true;
  const report = await h.orch.engine.executor.execute([REBASE, COMMIT, { kind: 'review-read', storyKey: KEY, round: 1 }, { kind: 'review-gates', storyKey: KEY, round: 1 }]);
  assert.equal(reads(), 0, 'no call of the code host');
  assert.equal(report.executed, 0);
  assert.deepEqual(report.failedStories, [KEY]);
  h.orch.engine.leadCfg.killSwitch = false;
  await h.orch.engine.executor.execute([REBASE]);
  assert.ok(reads() > 0, 'the action runs when the switch is off');
});

test('the git work of the tick needs a free slot of limits.maxParallelRuns, and takes the slot while it runs', async (t) => {
  const { h, reads } = await setup(t, { limits: { maxParallelRuns: 1 } });
  const { running } = h.orch.engine;
  running.begin({ id: 'OTHER-1:implement-part:1', storyKey: 'OTHER-1', agent: true, needs: [], startedAt: h.clock.now().toISOString() });
  const held = await h.orch.engine.executor.execute([REBASE]);
  assert.equal(reads(), 0);
  assert.equal(held.skipped, 1);
  running.end('OTHER-1:implement-part:1');
  const seen: number[] = [];
  const original = h.host.repoInfo.bind(h.host);
  h.host.repoInfo = (repo: RepoRef) => {
    seen.push(running.size);
    return original(repo);
  };
  await h.orch.engine.executor.execute([REBASE]);
  assert.deepEqual(seen.slice(0, 1), [1], 'the action counts as one running unit while it works');
  assert.equal(running.size, 0, 'and the slot is free again after it');
});

test('a slot that is free again lets the action run, and two slots let it run next to a unit', async (t) => {
  const { h, reads } = await setup(t, { limits: { maxParallelRuns: 2 } });
  h.orch.engine.running.begin({ id: 'OTHER-1:implement-part:1', storyKey: 'OTHER-1', agent: true, needs: [], startedAt: h.clock.now().toISOString() });
  await h.orch.engine.executor.execute([REBASE]);
  assert.ok(reads() > 0);
});

test('light actions (a tracker message, a state change) never need a slot', async (t) => {
  const { h } = await setup(t);
  h.orch.engine.running.begin({ id: 'OTHER-1:implement-part:1', storyKey: 'OTHER-1', agent: true, needs: [], startedAt: h.clock.now().toISOString() });
  h.orch.engine.leadCfg.killSwitch = true;
  const report = await h.orch.engine.executor.execute([{ kind: 'post-message', storyKey: KEY, message: { marker: 'm', body: 'x' }, idempotencyKey: 'k' }]);
  assert.equal(report.executed, 1);
});
