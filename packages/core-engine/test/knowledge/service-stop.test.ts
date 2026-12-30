import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { CommandResult, CommandRunner } from '../../src/knowledge/types.ts';
import { askedQuestionId, makeRig, REPO, STORY } from './service-helpers.ts';
import type { Rig } from './service-helpers.ts';

const JAVA: CommandResult = { exitCode: 0, output: 'openjdk version "21.0.4"', timedOut: false };
const OK: CommandResult = { exitCode: 0, output: '', timedOut: false };
const STOPPED: CommandResult = { exitCode: -1, output: '', timedOut: false };

/** A runner that does not end until the signal of its call aborts. It gives the exit code of a stopped program. */
function waitingRunner(program: string, entered: PromiseWithResolvers<undefined>): CommandRunner {
  return (argv, options) => {
    if (argv[0] !== program) return Promise.resolve(argv[0] === 'java' ? JAVA : OK);
    return new Promise((resolve) => {
      entered.resolve(undefined);
      options.signal?.addEventListener('abort', () => {
        resolve(STOPPED);
      }, { once: true });
    });
  };
}

async function approve(rig: Rig): Promise<void> {
  await rig.service.answer(REPO, STORY, { round: 1, answers: [{ questionId: await askedQuestionId(rig), text: 'approve' }] }, STORY.owner);
}

async function within<T>(work: Promise<T>): Promise<T | 'hung'> {
  // The timer does not keep the process alive after the test, so the file ends at once.
  return Promise.race([work, delay(2000, 'hung' as const, { ref: false })]);
}

function releaseAfter(t: TestContext, controller: AbortController): void {
  t.after(() => {
    controller.abort();
  });
}

test('TC-507 prepare gives its signal to the commands of the profile check', async (t) => {
  const seen: (AbortSignal | undefined)[] = [];
  const rig = await makeRig(t, {
    runCommand: (argv, options) => {
      seen.push(options.signal);
      return Promise.resolve(argv[0] === 'java' ? JAVA : OK);
    },
  });
  assert.equal((await rig.service.prepare(REPO, STORY)).status, 'needs-approval');
  await approve(rig);
  const controller = new AbortController();
  assert.equal((await rig.service.prepare(REPO, STORY, { signal: controller.signal })).status, 'ready');
  assert.ok(seen.length >= 2, 'the tool check and fullCheck ran');
  assert.ok(seen.every((signal) => signal === controller.signal));
});

test('TC-501 prepare gives its signal to the analysis agent run', async (t) => {
  const rig = await makeRig(t);
  const controller = new AbortController();
  await rig.service.prepare(REPO, STORY, { signal: controller.signal });
  assert.equal(rig.units.calls.find((entry) => entry.unit === 'analyze')?.call.signal, controller.signal);
});

test('TC-526 prepare gives its signal to the git sync of the source clone', async (t) => {
  const rig = await makeRig(t);
  const controller = new AbortController();
  await rig.service.prepare(REPO, STORY, { signal: controller.signal });
  assert.deepEqual(rig.git.signals, [controller.signal]);
});

test('TC-507 a stop during the tool check ends the gate with a stop and without a fix round', async (t) => {
  const entered = Promise.withResolvers<undefined>();
  const rig = await makeRig(t, { runCommand: waitingRunner('java', entered) });
  await rig.service.prepare(REPO, STORY);
  await approve(rig);
  const controller = new AbortController();
  releaseAfter(t, controller);
  const prepared = rig.service.prepare(REPO, STORY, { signal: controller.signal });
  await within(entered.promise);
  controller.abort();
  const result = await within(prepared);
  assert.notEqual(result, 'hung', 'the gate ends when the signal aborts');
  assert.equal(result === 'hung' ? '' : result.status, 'blocked');
  assert.match(result === 'hung' || result.status !== 'blocked' ? '' : result.reason, /stopped/);
  assert.doesNotMatch(result === 'hung' || result.status !== 'blocked' ? '' : result.reason, /missing/);
  assert.equal(rig.units.count('fix'), 0);
});

test('TC-507 a stop during fullCheck ends the gate with a stop and without a fix round', async (t) => {
  const entered = Promise.withResolvers<undefined>();
  const rig = await makeRig(t, { runCommand: waitingRunner('mvn', entered) });
  await rig.service.prepare(REPO, STORY);
  await approve(rig);
  const controller = new AbortController();
  releaseAfter(t, controller);
  const prepared = rig.service.prepare(REPO, STORY, { signal: controller.signal });
  await within(entered.promise);
  controller.abort();
  const result = await within(prepared);
  assert.notEqual(result, 'hung', 'the gate ends when the signal aborts');
  assert.equal(result === 'hung' ? '' : result.status, 'blocked');
  assert.equal(rig.units.count('fix'), 0);
});
