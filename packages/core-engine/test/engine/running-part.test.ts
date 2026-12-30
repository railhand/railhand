import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import { buildSubTaskInput, runGit } from '@railhand/core-testkit';
import { readRunLog } from '../../src/log/run-log.ts';
import { planPassedMarker } from '../../src/workflow/ids.ts';
import { buildPartRecord, KEY } from '../builders.ts';
import { buildRecord, makeEngine } from './helpers.ts';
import type { EngineHarness } from './helpers.ts';

const REPO = { hostId: 'github', owner: 'yourcompany', name: 'sample' };
const BRANCH = 'ai/task-0001-01-x';

/** A part with a pull request whose required check failed. The branch of the part is on the fake remote. */
async function partWithFailedCheck(h: EngineHarness): Promise<void> {
  const seed = join(h.workDir, 'seed');
  await runGit(['clone', h.host.bareRepoPath(REPO), seed]);
  await runGit(['checkout', '-b', BRANCH], { cwd: seed });
  await runGit(['commit', '--allow-empty', '-m', 'part work'], { cwd: seed });
  await runGit(['push', 'origin', BRANCH], { cwd: seed });
  const sha = (await runGit(['rev-parse', 'HEAD'], { cwd: seed })).trim();
  const pr = await h.host.openDraftPullRequest(REPO, { title: 't', body: 'b', head: BRANCH, base: 'main' });
  h.host.setPullRequest(REPO, pr.number, { headSha: sha });
  (await h.host.repoInfo(REPO)).requiredChecks.push('build');
  h.host.setChecks(sha, [{ id: 'c1', name: 'build', status: 'completed', conclusion: 'failure', source: 'check-run' }]);
  const record = buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'PR_REVIEW', subTaskKey: `${KEY}-01`, branch: BRANCH, pr: { number: pr.number, url: pr.url } })] });
  record.handled.commentIds.push(planPassedMarker(KEY, 1), `railhand:${KEY}:knowledge-ready`);
  await h.addStory(record);
  await h.tracker.upsertSubTask(KEY, buildSubTaskInput(1));
}

test('a tick while the CI fix agent works starts no second unit of the part and does not touch its checkout', async (t) => {
  const h = await makeEngine(t, { config: { limits: { maxParallelRuns: 2 } } });
  await partWithFailedCheck(h);
  const entered = Promise.withResolvers<string>();
  const prompts: string[] = [];
  h.options.services = {
    ...h.options.services,
    units: {
      run: (input) =>
        new Promise((resolve) => {
          prompts.push(input.promptId);
          entered.resolve(input.promptId);
          const stop = (): void => {
            resolve({ ok: false, unitId: `${KEY}-01:${input.promptId}:1`, promptId: input.promptId, runDir: '', error: new OrchError('agent', 'stopped', { system: 'agent' }), outcome: 'crashed', costUsd: 0, runs: 1 });
          };
          input.signal?.addEventListener('abort', stop, { once: true });
        }),
    },
  };
  const orch = await h.restart();
  const first = await orch.tick();
  assert.deepEqual(first.started, [`${KEY}-01:fix-findings:1`]);
  assert.equal(await entered.promise, 'fix-findings');
  const second = await orch.tick();
  assert.deepEqual(second.started, []);
  assert.deepEqual(prompts, ['fix-findings']);
  assert.equal(h.gates.codeRequests.length, 0, 'no gates run while the agent works');
  const checkouts = (await readRunLog(h.paths.runLog(KEY))).filter((event) => event.kind === 'checkout');
  assert.equal(checkouts.length, 1, 'only the first tick prepared the checkout');
  await orch.stop();
});
