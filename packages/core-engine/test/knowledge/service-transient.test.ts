import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOrchError, OrchError } from '@railhand/core-api';
import { knowledgeCommand } from '../../src/commands/knowledge.ts';
import { createKnowledgeUnits } from '../../src/knowledge/units.ts';
import type { UnitRunLike } from '../../src/knowledge/units.ts';
import { buildRecord, makeEngine } from '../engine/helpers.ts';
import { KEY } from '../builders.ts';
import { approveAndPrepare, knowledge, makeRig, REPO, STORY } from './service-helpers.ts';

test('TC-532 createKnowledgeUnits keeps the OrchError of a failed agent run', async () => {
  const err = new OrchError('transient', 'pi error: 503 Service Unavailable', { system: 'pi', httpStatus: 503 });
  const runner: UnitRunLike = {
    run: () => Promise.resolve({ ok: false, unitId: 'u', promptId: 'analyze-repository', runDir: '/run', error: err, outcome: 'crashed', costUsd: 0, runs: 1 }),
  };
  const outcome = await createKnowledgeUnits(runner, { baseDirOf: () => '/b' }).analyze({
    storyKey: 'TASK-0001',
    repository: 'demo',
    round: 1,
    sourceDir: '/src',
    variables: {},
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error, err);
});

test('TC-532 a transient failure of analyze-repository rethrows when profile.md is missing, and blocks for a permanent or agent error', async (t) => {
  const transient = new OrchError('transient', 'pi error: 503 Service Unavailable', { system: 'pi', httpStatus: 503 });
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: false, message: 'analyze-repository failed (crashed): pi error: 503', error: transient }];
  await assert.rejects(
    () => rig.service.prepare(REPO, STORY),
    (error: unknown) => isOrchError(error) && error.kind === 'transient' && error.system === 'pi' && error.httpStatus === 503,
  );

  const agentRig = await makeRig(t);
  const agentErr = new OrchError('agent', 'missing Change log', { system: 'agent-run' });
  agentRig.units.analyzeQueue = [{ ok: false, message: 'analyze-repository failed (failed): missing Change log', error: agentErr }];
  const blocked = await agentRig.service.prepare(REPO, STORY);
  assert.equal(blocked.status, 'blocked');
  assert.match(blocked.reason, /profile\.md could not be made/);
});

test('TC-532 a transient failure of analyze-repository does not throw when profile.md already exists', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge() }];
  await rig.service.prepare(REPO, STORY);
  await approveAndPrepare(rig);

  // Remove standards.md so analyze-repository runs again while profile.md stays present.
  await rig.service.store(REPO.name).archive('standards.md', '2026-10-02T00:00:00Z');
  const transient = new OrchError('transient', 'pi error: Connection error.: other side closed', { system: 'pi' });
  rig.units.analyzeQueue = [{ ok: false, message: 'analyze-repository failed (crashed): other side closed', error: transient }];
  const ready = await rig.service.prepare(REPO, STORY);
  assert.equal(ready.status, 'ready');
});

test('TC-532 knowledge refresh prints a transient error and returns exit code 1', async (t) => {
  const rig = await makeRig(t);
  const transient = new OrchError('transient', 'pi error: 503 Service Unavailable', { system: 'pi', httpStatus: 503 });
  rig.units.analyzeQueue = [{ ok: false, message: 'analyze-repository failed (crashed): 503', error: transient }];
  const errLines: string[] = [];
  const code = await knowledgeCommand(
    ['refresh', REPO.name],
    {
      workDir: rig.root,
      config: { knowledge: { ttl: '30d', maxFileKb: 20 } },
      clock: rig.clock,
      service: rig.service,
      resolveRepo: () => Promise.resolve(REPO),
      owner: STORY.owner,
    },
    { out: () => undefined, err: (line) => errLines.push(line) },
  );
  assert.equal(code, 1);
  assert.ok(errLines.some((line) => line.includes('503 Service Unavailable')));
});

test('TC-532 Team Lead retries prepare-knowledge after a transient error without blocking and without consuming a fix round', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('ANALYZING', { repository: 'github:acme/service' }));
  let attempts = 0;
  h.knowledge.prepare = () => {
    attempts += 1;
    if (attempts === 1) return Promise.reject(new OrchError('transient', 'pi error: 503 Service Unavailable', { system: 'pi', httpStatus: 503 }));
    return Promise.resolve({ status: 'ready', versions: { 'profile.md': '2026-10-01T00:00:00Z' }, warnings: [] });
  };
  await h.orch.tick();
  await h.orch.settled();
  const afterFail = await h.state.load(KEY);
  assert.equal(afterFail?.state, 'ANALYZING');
  assert.equal(afterFail.counters.specFixRounds, 0);
  assert.equal(afterFail.counters.transientRetries[`${KEY}:knowledge`], 1);
  assert.equal(afterFail.decisions.at(-1)?.rule, 'LEAD-TRANSIENT');

  h.clock.advance(15_000);
  await h.orch.tick();
  await h.orch.followUp();
  await h.orch.settled();
  await h.orch.stop();
  const afterRetry = await h.state.load(KEY);
  assert.equal(attempts, 2);
  assert.equal(afterRetry?.counters.specFixRounds, 0);
  assert.equal(afterRetry.counters.transientRetries[`${KEY}:knowledge`], undefined);
});

test('TC-532 a transient failure of git.sync rethrows so the Team Lead retries instead of blocking', async (t) => {
  const rig = await makeRig(t);
  rig.git.sync = () => Promise.reject(new OrchError('transient', 'git fetch failed (timeout): timed out', { system: 'git' }));
  await assert.rejects(
    () => rig.service.prepare(REPO, STORY),
    (error: unknown) => isOrchError(error) && error.kind === 'transient' && error.system === 'git',
  );
});

test('TC-542 a transient failure of fix-profile is thrown for a retry and the fix round is not counted', async (t) => {
  const rig = await makeRig(t);
  rig.commandResults.mvn = { exitCode: 1, output: 'BUILD FAILURE', timedOut: false };
  const transient = new OrchError('transient', 'pi error: 503 Service Unavailable', { system: 'pi', httpStatus: 503 });
  rig.units.fixQueue = [{ ok: false, message: 'fix-profile failed (crashed): 503', error: transient }];
  await rig.service.prepare(REPO, STORY);
  await assert.rejects(() => approveAndPrepare(rig), (error: unknown) => error === transient);
  // Two more outages use no round, so the two rounds of AC-504.3 are still left.
  await assert.rejects(() => rig.service.prepare(REPO, STORY), (error: unknown) => error === transient);
  await assert.rejects(() => rig.service.prepare(REPO, STORY), (error: unknown) => error === transient);
  assert.deepEqual(rig.units.calls.filter((entry) => entry.unit === 'fix').map((entry) => entry.call.round), [1, 1, 1]);
});
