import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { exec } from '../../src/platform/exec.ts';
import { isProcessAlive } from '../../src/work/lock.ts';
import { gate, makeRunner, tick, untilAbort, VALID_AGENT_RESULT, writes } from './helpers.ts';
import type { Behavior } from './helpers.ts';

const MINUTE = 60_000;

/** A child process that prints its PID and sleeps. The run stops it through the abort signal. */
function sleepingChild(pids: number[], started: { open(): void }): Behavior {
  return async (input, signal) => {
    await exec(process.execPath, ['-e', 'console.log(process.pid); setTimeout(() => {}, 120000)'], {
      env: input.env,
      signal,
      onLine: (line) => {
        pids.push(Number(line));
        started.open();
      },
    });
    return undefined;
  };
}

async function waitUntilGone(pid: number): Promise<boolean> {
  for (let index = 0; index < 100; index++) {
    if (!isProcessAlive(pid)) return true;
    await delay(50);
  }
  return false;
}

test('TC-604 an agent that is silent for 11 minutes with stallMinutes 10 is stopped, the tree is killed, the log is saved', { skip: process.platform === 'win32' }, async (t) => {
  const pids: number[] = [];
  const started = gate();
  const kit = await makeRunner(t, { behaviors: [sleepingChild(pids, started)] });
  const running = kit.runner.run(kit.input());
  await started.promise;
  assert.equal(isProcessAlive(pids[0] ?? 0), true);
  kit.clock.advance(11 * MINUTE);
  const result = await running;
  assert.ok(!result.ok);
  assert.equal(result.outcome, 'stalled');
  assert.equal(result.error.kind, 'agent');
  assert.equal(result.dropSession, true);
  assert.equal(await waitUntilGone(pids[0] ?? 0), true, 'the child process is still alive');
  await access(join(result.runDir, 'agent.log'));
  assert.match(await readFile(join(result.runDir, 'agent.log'), 'utf8'), /run TASK-0001:write-spec:1/);
});

test('TC-604 each output line starts the stall time again', async (t) => {
  const started = gate();
  let outputLine: () => void = () => undefined;
  const behavior: Behavior = async (input, signal) => {
    outputLine = () => {
      input.onOutput('still working');
    };
    started.open();
    await untilAbort(signal);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  const running = kit.runner.run(kit.input());
  await started.promise;
  kit.clock.advance(6 * MINUTE);
  outputLine();
  kit.clock.advance(6 * MINUTE);
  await tick();
  kit.clock.advance(3 * MINUTE);
  await tick();
  outputLine();
  kit.clock.advance(9 * MINUTE);
  await tick();
  kit.clock.advance(2 * MINUTE);
  const result = await running;
  assert.ok(!result.ok);
  assert.equal(result.outcome, 'stalled');
  assert.equal(kit.agent.inputs.length, 1);
});

test('TC-604 a run that is longer than agent.timeoutMinutes ends with the outcome timeout', async (t) => {
  const started = gate();
  const behavior: Behavior = async (_input, signal) => {
    started.open();
    await untilAbort(signal);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  const running = kit.runner.run(kit.input({ limits: { timeoutMinutes: 1, stallMinutes: 1000 } }));
  await started.promise;
  kit.clock.advance(2 * MINUTE);
  const result = await running;
  assert.ok(!result.ok);
  assert.equal(result.outcome, 'timeout');
  assert.match(result.error.message, /longer than the time limit/);
});

test('TC-604 an agent that does not stop after the abort is given up after the grace time', async (t) => {
  const started = gate();
  const behavior: Behavior = () => {
    started.open();
    return new Promise(() => undefined);
  };
  const kit = await makeRunner(t, { behaviors: [behavior], deps: { graceMs: 5000 } });
  const running = kit.runner.run(kit.input());
  await started.promise;
  kit.clock.advance(11 * MINUTE);
  await tick();
  kit.clock.advance(6000);
  const result = await running;
  assert.ok(!result.ok);
  assert.equal(result.outcome, 'stalled');
  assert.match(await readFile(join(result.runDir, 'agent.log'), 'utf8'), /run TASK-0001:write-spec:1/);
});

test('TC-604 the caller can stop a run with a signal', async (t) => {
  const started = gate();
  const behavior: Behavior = async (_input, signal) => {
    started.open();
    await untilAbort(signal);
    return { status: 'failed', message: 'aborted by the caller' };
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  const controller = new AbortController();
  const running = kit.runner.run(kit.input({ signal: controller.signal }));
  await started.promise;
  controller.abort();
  const result = await running;
  assert.ok(!result.ok);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.error.message, 'aborted by the caller');
});

test('TC-605 a fix round after a stalled run does not resume that session, a good session is resumed', async (t) => {
  const kit = await makeRunner(t, {
    behaviors: [writes(VALID_AGENT_RESULT, { status: 'stalled', sessionId: 'sess-1' }), writes(VALID_AGENT_RESULT, { sessionId: 'sess-2' })],
  });
  const stalled = await kit.runner.run(kit.input({ promptId: 'implement-part', partNumber: 1, variables: { specPart: 'P' } }));
  assert.ok(!stalled.ok);
  assert.equal(stalled.dropSession, true);
  const fix = await kit.runner.run(kit.input({ promptId: 'fix-gate', partNumber: 1, round: 1, variables: { failedCommand: 'mvn test' }, resumeSessionId: 'sess-1' }));
  assert.ok(fix.ok);
  assert.equal(kit.agent.inputs[1]?.resumeSessionId, undefined);
  assert.equal(fix.sessionId, 'sess-2');
  await kit.runner.run(kit.input({ promptId: 'fix-gate', partNumber: 1, round: 2, variables: { failedCommand: 'mvn test' }, resumeSessionId: 'sess-2' }));
  assert.equal(kit.agent.inputs[2]?.resumeSessionId, 'sess-2');
});

test('TC-605 a review run never resumes a session and uses read-only', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes('{"findings":[],"summary":"s"}', { sessionId: 'sess-9' })] });
  const result = await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' }, resumeSessionId: 'sess-9' }));
  assert.ok(result.ok);
  assert.equal(kit.agent.inputs[0]?.resumeSessionId, undefined);
  assert.equal(kit.agent.inputs[0]?.toolProfile, 'read-only');
});

test('TC-605 an agent without sessionResume gets no session and gives none back', async (t) => {
  const kit = await makeRunner(t, { capabilities: { sessionResume: false }, behaviors: [writes(VALID_AGENT_RESULT, { sessionId: 'sess-3' })] });
  const result = await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'x' }, resumeSessionId: 'sess-3' }));
  assert.ok(result.ok);
  assert.equal(kit.agent.inputs[0]?.resumeSessionId, undefined);
  assert.equal(result.sessionId, undefined);
});
