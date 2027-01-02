import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expectOrchError } from '@railhand/core-testkit';
import { createCopilotRunner } from '../src/index.ts';
import { baseEnv, FIXTURES } from './helpers/fake-copilot.ts';
import { NEVER, setupRun } from './helpers/setup.ts';

interface Dump {
  args: string[];
  stdin: string;
  cwd: string;
  env: Record<string, string>;
}

async function readDump(path: string): Promise<Dump> {
  return JSON.parse(await readFile(path, 'utf8')) as Dump;
}

test('TC-1308 an edit-build run sets COPILOT_SKILLS_DIRS, passes no-ask-user, parses the JSON lines and writes agent.log', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'edit-run.jsonl' }, input: { toolProfile: 'edit-build' } });
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'edit-run.jsonl', dumpTo });
  const seen: string[] = [];
  const outcome = await setup.runner.run({ ...setup.input, onOutput: (line) => seen.push(line) }, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.turns, 2);
  assert.equal(outcome.costUsd, undefined);
  assert.equal(outcome.logFile, join(setup.runDir, 'agent.log'));
  assert.equal(seen.length, 10);
  assert.match(await readFile(outcome.logFile, 'utf8'), /"type":"result"/);
  const dump = await readDump(dumpTo);
  assert.equal(dump.env.COPILOT_SKILLS_DIRS, `${setup.runDir}/skills`);
  assert.ok(dump.args.includes('--no-ask-user'));
  assert.ok(dump.args.includes('--allow-all-tools'));
  assert.equal(dump.cwd, setup.cwd);
});

test('TC-1308 a read-only run does not give allow-all-tools to the CLI', async (t) => {
  const setup = await setupRun(t, { input: { toolProfile: 'read-only' } });
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo, resultJson: { summary: 'ok' } });
  assert.equal((await setup.runner.run(setup.input, NEVER)).status, 'completed');
  const dump = await readDump(dumpTo);
  assert.ok(!dump.args.includes('--allow-all-tools'));
  assert.equal(dump.args[dump.args.indexOf('--deny-tool') + 1], 'shell');
  assert.equal(dump.stdin, '');
});

test('TC-1308 a question to the user gives waiting-for-input', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'question.jsonl', hang: true } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'waiting-for-input');
  assert.match(outcome.message ?? '', /deploy/);
});

test('TC-1308 a permission request that nobody answers gives waiting-for-input when the CLI stops', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'permission-request.jsonl', exitCode: 1 } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'waiting-for-input');
  assert.match(outcome.message ?? '', /rm -rf build/);
});

test('TC-1308 a permission request that stalls gives waiting-for-input, not stalled', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'permission-request.jsonl', hang: true }, input: { stallMs: 2000, timeoutMs: 20000 } });
  // The stall time is long, so a slow start of the fake CLI cannot end the run before the first line.
  assert.equal((await setup.runner.run(setup.input, NEVER)).status, 'waiting-for-input');
});

test('TC-1308 denied tools are named in the message of a completed run', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'permission-denied.jsonl' } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.match(outcome.message ?? '', /shell/);
});

test('TC-1308 an API 429 error is transient and an auth error is permanent', async (t) => {
  const limited = await setupRun(t, { fake: { fixture: 'api-error-429.jsonl', exitCode: 1 } });
  const transient = await expectOrchError(() => limited.runner.run(limited.input, NEVER));
  assert.equal(transient.kind, 'transient');
  assert.match(transient.message, /429/);
  const login = await setupRun(t, { fake: { fixture: 'auth-error.jsonl', exitCode: 1 } });
  const permanent = await expectOrchError(() => login.runner.run(login.input, NEVER));
  assert.equal(permanent.kind, 'permanent');
  assert.match(permanent.message, /copilot login/);
});

test('TC-1308 an auth text on stderr without a stream error is permanent, another exit code 1 is crashed', async (t) => {
  const login = await setupRun(t, { fake: { exitCode: 1, stderr: 'Error: No authentication information found. Run copilot login.' } });
  await login.fake.configure({ exitCode: 1, stderr: 'Error: No authentication information found. Run copilot login.' });
  assert.equal((await expectOrchError(() => login.runner.run(login.input, NEVER))).kind, 'permanent');
  const crash = await setupRun(t);
  await crash.fake.configure({ exitCode: 1, stderr: 'boom' });
  const outcome = await crash.runner.run(crash.input, NEVER);
  assert.equal(outcome.status, 'crashed');
  assert.match(outcome.message ?? '', /exit code 1: boom/);
});

test('TC-1308 another session error is failed, exit 0 without a result event is failed', async (t) => {
  const other = await setupRun(t, { fake: { fixture: 'other-error.jsonl', exitCode: 1 } });
  const failed = await other.runner.run(other.input, NEVER);
  assert.equal(failed.status, 'failed');
  assert.match(failed.message ?? '', /invalid answer/);
  const silent = await setupRun(t);
  await silent.fake.configure({ exitCode: 0 });
  const empty = await silent.runner.run(silent.input, NEVER);
  assert.equal(empty.status, 'failed');
  assert.match(empty.message ?? '', /without a result/);
  const bad = await setupRun(t, { fake: { fixture: 'success.jsonl', exitCode: 3 } });
  assert.equal((await bad.runner.run(bad.input, NEVER)).status, 'crashed');
});

test('TC-1308 a run that stalls, one that times out and one that is stopped have their own outcomes', async (t) => {
  const stalled = await setupRun(t, { fake: { hang: true }, input: { stallMs: 400, timeoutMs: 20000 } });
  assert.equal((await stalled.runner.run(stalled.input, NEVER)).status, 'stalled');
  const slow = await setupRun(t, { fake: { hang: true }, input: { stallMs: 20000, timeoutMs: 400 } });
  assert.equal((await slow.runner.run(slow.input, NEVER)).status, 'timeout');
  const stopped = await setupRun(t, { fake: { hang: true }, input: { stallMs: 20000, timeoutMs: 20000 } });
  const controller = new AbortController();
  setTimeout(() => {
    controller.abort();
  }, 400);
  assert.equal((await stopped.runner.run(stopped.input, controller.signal)).status, 'failed');
});

test('TC-1310 the CLI sees only the given env plus COPILOT_SKILLS_DIRS and the module extras', async (t) => {
  const setup = await setupRun(t, { runner: { extraEnv: { X: '1' }, extraArgs: ['--extra'] } });
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo });
  process.env.SECRET_X = 'leak';
  t.after(() => {
    delete process.env.SECRET_X;
  });
  await setup.runner.run({ ...setup.input, env: baseEnv() }, NEVER);
  const dump = await readDump(dumpTo);
  assert.equal(dump.env.SECRET_X, undefined);
  assert.equal(dump.env.X, '1');
  assert.equal(dump.args.at(-1), '--extra');
  assert.ok(dump.env.COPILOT_SKILLS_DIRS?.endsWith('/skills') === true || dump.env.COPILOT_SKILLS_DIRS?.endsWith('\\skills') === true);
});

test('TC-1308 version() reads the number from copilot --version and capabilities follow D-12 and D-13', async (t) => {
  const setup = await setupRun(t);
  assert.equal(await setup.runner.version(), '1.1.3');
  assert.deepEqual(setup.runner.capabilities, {
    webSearch: false,
    model: true,
    effortLevels: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    skills: { dir: 'skills' },
    costReport: true,
  });
  await setup.fake.configure({ version: 'weird output' });
  assert.equal(await setup.runner.version(), 'weird output');
  await setup.fake.configure({ exitCode: 3, version: '1.1.3' });
  const broken = createCopilotRunner({ ctx: setup.ctx, command: join(setup.root, 'no-such-copilot') });
  await assert.rejects(() => broken.version());
});

test('TC-1352 agent.log keeps the lines of a run while the process still runs and after it is stopped', async (t) => {
  const setup = await setupRun(t, { fake: { hang: true }, input: { stallMs: 20000, timeoutMs: 20000 } });
  const logFile = join(setup.runDir, 'agent.log');
  const controller = new AbortController();
  const running = setup.runner.run(setup.input, controller.signal);
  let text = '';
  for (let tries = 0; text === '' && tries < 500; tries += 1) {
    await sleep(20);
    text = await readFile(logFile, 'utf8').catch(() => '');
  }
  controller.abort();
  assert.equal((await running).status, 'failed');
  assert.notEqual(text, '', 'the log has the lines before the run ends');
  assert.ok((await readFile(logFile, 'utf8')).startsWith(text), 'the lines are kept after the stop');
});

test('TC-1308 a login text on an earlier stderr line is permanent, and a crashed run reports the last stderr lines', async (t) => {
  const login = await setupRun(t);
  await login.fake.configure({ exitCode: 1, stderr: 'Error: No authentication information found.\nSee the documentation for help.' });
  assert.equal((await expectOrchError(() => login.runner.run(login.input, NEVER))).kind, 'permanent');
  const crash = await setupRun(t);
  await crash.fake.configure({ exitCode: 1, stderr: 'first line\n\n  second line  \nthird line\nfourth line' });
  const outcome = await crash.runner.run(crash.input, NEVER);
  assert.equal(outcome.status, 'crashed');
  assert.match(outcome.message ?? '', /exit code 1: second line third line fourth line$/);
});

test('TC-1305 an empty final answer of the model (exit code 1, result.json written) is completed, other exit codes stay crashed', async (t) => {
  const stderr = 'Error: The model returned an empty response, so the run produced no answer.';
  const recorded = join(import.meta.dirname, 'fixtures', '1.0.115', 'empty-response.jsonl');
  const empty = await setupRun(t, { fake: { fixture: recorded, exitCode: 1, stderr } });
  const outcome = await empty.runner.run(empty.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.match(outcome.message ?? '', /empty final answer/);
  const noResult = await setupRun(t);
  await noResult.fake.configure({ exitCode: 1, stderr });
  assert.equal((await noResult.runner.run(noResult.input, NEVER)).status, 'crashed');
});

test('TC-1352 a write error of agent.log logs a warning and does not stop the run', async (t) => {
  const setup = await setupRun(t);
  const warnings: string[] = [];
  const runner = createCopilotRunner({
    ctx: { ...setup.ctx, logger: { ...setup.ctx.logger, warn: (message) => warnings.push(message) } },
    command: setup.fake.command,
  });
  await mkdir(join(setup.runDir, 'agent.log'));
  const outcome = await runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.ok(warnings.some((message) => message.includes('agent.log')));
});

const CUT_SECRET = 'tok-3f9a1c7e5b2d8a4f';

test('TC-868 a secret that the cut of an error message would divide is masked before the cut', async (t) => {
  const setup = await setupRun(t);
  await setup.fake.configure({ exitCode: 1, stderr: `${'x'.repeat(190)} ${CUT_SECRET}` });
  setup.ctx.mask = (text) => text.replaceAll(CUT_SECRET, '***');
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'crashed');
  assert.match(outcome.message ?? '', /xxx \*\*\*/);
  assert.ok(!(outcome.message ?? '').includes('tok-3'), outcome.message);
});

test('TC-868 a secret in the text of the credit limit is masked before the cut', async (t) => {
  const setup = await setupRun(t);
  const fixture = join(setup.root, 'limit.jsonl');
  // The error cuts the text of the CLI after 300 characters, which is in the middle of the secret.
  const data = { warningType: 'session_limits', message: `${'x'.repeat(289)} ${CUT_SECRET}` };
  await writeFile(fixture, `${JSON.stringify({ type: 'session.warning', data })}\n`);
  await setup.fake.configure({ fixture });
  setup.ctx.mask = (text) => text.replaceAll(CUT_SECRET, '***');
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.match(error.message, /AI credit limit.*x \*\*\*/);
  assert.ok(!error.message.includes('tok-3'), error.message);
});

test('TC-868 a secret in the line of a refusal is masked before the cut', async (t) => {
  const setup = await setupRun(t);
  // The error cuts the line after 300 characters, which is in the middle of the secret.
  await setup.fake.configure({ exitCode: 1, stderr: `Access denied by policy settings ${'x'.repeat(256)} ${CUT_SECRET}` });
  setup.ctx.mask = (text) => text.replaceAll(CUT_SECRET, '***');
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.match(error.message, /Access denied by policy settings x+ \*\*\*/);
  assert.ok(!error.message.includes('tok-3'), error.message);
});

test('TC-1308 each line is masked before it is written, so agent.log of a killed run has no secret (AC-804.3)', async (t) => {
  const setup = await setupRun(t);
  await setup.fake.configure({ fixture: 'success.jsonl', stderr: `token ${CUT_SECRET}`, resultJson: { summary: 'ok' } });
  // The engine never runs here, so the file is what a killed orchestrator leaves behind.
  setup.ctx.mask = (text) => text.replaceAll(CUT_SECRET, '***').replaceAll('"type":"result"', '###');
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  const log = await readFile(join(setup.runDir, 'agent.log'), 'utf8');
  assert.match(log, /token \*\*\*/);
  assert.ok(!log.includes(CUT_SECRET), log);
  assert.ok(!log.includes('"type":"result"') && log.includes('###'), 'the lines of stdout are masked too');
});

test('TC-1374 silence while a tool of the agent runs is not a stall, and silence after it ended is one', async (t) => {
  const setup = await setupRun(t);
  const recorded = (await readFile(join(FIXTURES, '..', '1.1.3', 'edit-run.jsonl'), 'utf8')).split('\n');
  const end = recorded.findIndex((line) => line.includes('"tool.execution_complete"'));
  /** The fake prints the first `count` recorded lines and then stays silent. */
  const replay = async (count: number): Promise<void> => {
    const fixture = join(setup.root, 'replay.jsonl');
    await writeFile(fixture, `${recorded.slice(0, count).join('\n')}\n`);
    await setup.fake.configure({ fixture, hang: true });
  };
  const states: boolean[] = [];
  // The stall time also counts the start of the program, so it is long enough for a slow machine.
  await replay(end);
  const running = await setup.runner.run({ ...setup.input, stallMs: 2000, timeoutMs: 5000, onToolState: (state) => states.push(state) }, NEVER);
  assert.equal(running.status, 'timeout');
  assert.equal(states.at(-1), true);
  await replay(end + 1);
  assert.equal((await setup.runner.run({ ...setup.input, stallMs: 2000, timeoutMs: 20_000 }, NEVER)).status, 'stalled');
});

test('TC-1378 a permission request without an answer gives waiting-for-input, also when its tool has started', async (t) => {
  const setup = await setupRun(t);
  const [turn, message, request] = (await readFile(join(FIXTURES, 'permission-request.jsonl'), 'utf8')).split('\n');
  const started = JSON.stringify({ type: 'tool.execution_start', data: { toolCallId: 'call_01', toolName: 'bash' } });
  const fixture = join(setup.root, 'replay.jsonl');
  await writeFile(fixture, `${[turn, message, started, request].join('\n')}\n`);
  await setup.fake.configure({ fixture, hang: true });
  const outcome = await setup.runner.run({ ...setup.input, stallMs: 2000, timeoutMs: 20_000 }, NEVER);
  assert.equal(outcome.status, 'waiting-for-input');
});
