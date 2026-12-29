import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CommandResult, CommandRunner } from '../../src/knowledge/types.ts';
import { approveAndPrepare, knowledge, makeRig, profileText, REPO, STORY } from './service-helpers.ts';

const MINUTE = 60_000;
const OK: CommandResult = { exitCode: 0, output: 'openjdk version "21.0.4"', timedOut: false };

/** A runner that keeps the time limit of each command, as minutes. */
function recorder(): { runCommand: CommandRunner; limits: string[] } {
  const limits: string[] = [];
  return {
    limits,
    runCommand: (argv, options) => {
      limits.push(`${argv[0] ?? ''} ${String(options.timeoutMs / MINUTE)}`);
      return Promise.resolve(OK);
    },
  };
}

async function limitsOf(t: Parameters<typeof makeRig>[0], timeouts: unknown): Promise<string[]> {
  const { runCommand, limits } = recorder();
  const rig = await makeRig(t, { runCommand });
  const profile = profileText({ install: 'npm ci --ignore-scripts' }, timeouts === undefined ? {} : { timeouts });
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile }) }];
  await rig.service.prepare(REPO, STORY);
  assert.equal((await approveAndPrepare(rig)).status, 'ready');
  return limits;
}

test('TC-507 the profile check gives install and fullCheck the time of timeouts in profile.md', async (t) => {
  assert.deepEqual(await limitsOf(t, { install: 45, fullCheck: 90 }), ['java 30', 'npm 45', 'mvn 90']);
});

test('TC-507 without timeouts the profile check gives 30 minutes and 60 minutes to fullCheck', async (t) => {
  assert.deepEqual(await limitsOf(t, undefined), ['java 30', 'npm 30', 'mvn 60']);
});

test('TC-507 a timeouts entry that is not a number is ignored and the other entries stay', async (t) => {
  assert.deepEqual(await limitsOf(t, { install: 'long', fullCheck: 90 }), ['java 30', 'npm 30', 'mvn 90']);
});

test('TC-507 a timed out command names the timeouts key that gives it more time', async (t) => {
  const rig = await makeRig(t);
  rig.commandResults.mvn = { exitCode: 1, output: '', timedOut: true };
  await rig.service.prepare(REPO, STORY);
  const result = await approveAndPrepare(rig);
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /set timeouts\.fullCheck \(minutes\) in .*profile\.md/);
});
