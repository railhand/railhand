import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toReport } from '../../src/engine/gate-adapter.ts';
import { runGates } from '../../src/gates/runner.ts';
import type { GateProfile, GateResult } from '../../src/gates/types.ts';
import { at, gateDeps, gateInput, makeRepo } from './helpers.ts';

async function gate3(t: Parameters<typeof makeRepo>[0], repo: string, profile: Omit<GateProfile, 'commands'>): Promise<GateResult> {
  const input = await gateInput(t, repo, { gates: [3], profile: { commands: { fastTest: 'x' }, ...profile } });
  return at(await runGates(input, gateDeps()), 0);
}

test('TC-402 a cleanup path that the profile must not have is a permanent ERROR, so it is not tried again', async (t) => {
  const repo = await makeRepo(t);
  const cases: Omit<GateProfile, 'commands'>[] = [{ coverageReport: ' ' }, { testResults: ['.'] }, { testResults: ['../outside'] }, { testResults: ['src'] }, { testResults: ['.git'] }];
  for (const profile of cases) {
    const result = await gate3(t, repo, profile);
    assert.deepEqual([result.status, result.errorKind], ['ERROR', 'permanent'], JSON.stringify(profile));
    assert.equal(toReport(result).errorKind, 'permanent', 'the report keeps the kind for the Team Lead');
  }
});

test('TC-402 a git failure while the cleanup lists tracked files stays a transient ERROR', async (t) => {
  const repo = await makeRepo(t);
  await writeFile(join(repo, '.git/index'), 'broken');
  const result = await gate3(t, repo, { testResults: ['src'] });
  assert.deepEqual([result.status, result.errorKind], ['ERROR', 'transient']);
  assert.match(result.reason, /git could not list the tracked files/);
});
