import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expectOrchError } from '@railhand/core-testkit';
import { createCursorCliRunner } from '../src/index.ts';
import { baseEnv, FIXTURES, installFakeCursor } from './helpers/fake-cursor.ts';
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

test('TC-1307 a successful run reports the session, no cost, no turns, passes lines and writes agent.log', async (t) => {
  const setup = await setupRun(t, { fake: { resultJson: { summary: 'ok' } } });
  const seen: string[] = [];
  const outcome = await setup.runner.run({ ...setup.input, onOutput: (line) => seen.push(line) }, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.sessionId, 'c-1');
  assert.equal(outcome.costUsd, undefined);
  assert.equal(outcome.turns, undefined);
  assert.equal(outcome.logFile, join(setup.runDir, 'agent.log'));
  assert.equal(seen.length, 10);
  assert.match(await readFile(outcome.logFile, 'utf8'), /"subtype":"success"/);
});

test('TC-1307 the prompt file goes to stdin with its skill list, the CLI runs in cwd with the call flags', async (t) => {
  const setup = await setupRun(t, { input: { model: 'm-1' } });
  const prompt = 'Skills for this run:\n- code-smells\n- tdd\n\nDo the task.\n';
  await writeFile(setup.input.promptFile, prompt);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo });
  await setup.runner.run(setup.input, NEVER);
  const dump = await readDump(dumpTo);
  assert.equal(dump.stdin, prompt);
  assert.equal(dump.cwd, setup.cwd);
  assert.deepEqual(dump.args, ['-p', '--output-format', 'stream-json', '--force', '--model', 'm-1']);
  assert.deepEqual(await readdir(setup.runDir), ['agent.log', 'prompt.md']);
});

test('TC-1307 without agent on PATH the module uses cursor-agent', async (t) => {
  const setup = await setupRun(t, { fake: { name: 'cursor-agent' }, runner: { command: 'agent' } });
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ name: 'cursor-agent', fixture: 'success.jsonl', dumpTo });
  const env = { ...baseEnv(), PATH: dirname(setup.fake.command) };
  const outcome = await setup.runner.run({ ...setup.input, env }, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.costUsd, undefined);
  assert.ok((await readDump(dumpTo)).args.includes('--force'));
});

test('TC-1307 a configured command has no fallback and a missing program is an error', async (t) => {
  const setup = await setupRun(t, { runner: { command: 'no-such-cursor-agent' } });
  // A working `cursor-agent` is on PATH, so a wrong fallback would start it and the run would not fail.
  await installFakeCursor(dirname(setup.fake.command), { name: 'cursor-agent', fixture: 'success.jsonl' });
  const env = { ...baseEnv(), PATH: dirname(setup.fake.command) };
  await assert.rejects(setup.runner.run({ ...setup.input, env }, NEVER), /no-such-cursor-agent/);
});

test('TC-1307 capabilities have no skills and no cost report', async (t) => {
  const setup = await setupRun(t);
  assert.deepEqual(setup.runner.capabilities, { webSearch: false, model: true, skills: false, costReport: false });
  assert.equal(await setup.runner.version(), '2025.10.02-handwritten');
  await setup.fake.configure({ version: 'weird output' });
  assert.equal(await setup.runner.version(), 'weird output');
});

test('TC-1310 the CLI sees only the given env and extraEnv of the wrapper', async (t) => {
  const setup = await setupRun(t);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo });
  process.env.SECRET_X = 'leak';
  t.after(() => {
    delete process.env.SECRET_X;
  });
  await setup.runner.run({ ...setup.input, env: baseEnv() }, NEVER);
  assert.equal((await readDump(dumpTo)).env.SECRET_X, undefined);
  const wrapped = createCursorCliRunner({ ctx: setup.ctx, command: setup.fake.command, extraEnv: { X: '1' }, extraArgs: ['--extra'] });
  await wrapped.run(setup.input, NEVER);
  const dump = await readDump(dumpTo);
  assert.equal(dump.env.X, '1');
  assert.equal(dump.args.at(-1), '--extra');
});

test('TC-1307 an edit run completes', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'edit-run.jsonl' }, input: { toolProfile: 'edit-build' } });
  assert.equal((await setup.runner.run(setup.input, NEVER)).status, 'completed');
});

test('a --version probe that times out is transient, so the Team Lead tries again', async (t) => {
  const setup = await setupRun(t);
  const ctx = { ...setup.ctx, exec: () => Promise.resolve({ exitCode: -1, stdout: '', stderr: '', timedOut: true }) };
  const runner = createCursorCliRunner({ ctx, command: setup.fake.command });
  const error = await expectOrchError(() => runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'transient');
  assert.match(error.message, /--version" did not answer in time/);
});

test('TC-1307 a failing --version is a permanent error', async (t) => {
  const setup = await setupRun(t, { fake: { versionExitCode: 2 } });
  assert.equal((await expectOrchError(() => setup.runner.version())).kind, 'permanent');
  assert.equal((await expectOrchError(() => setup.runner.run(setup.input, NEVER))).kind, 'permanent');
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

test('TC-1352 a write error of agent.log logs a warning and does not stop the run', async (t) => {
  const setup = await setupRun(t);
  const warnings: string[] = [];
  const runner = createCursorCliRunner({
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

test('TC-1307 each line is masked before it is written, so agent.log of a killed run has no secret (AC-804.3)', async (t) => {
  const setup = await setupRun(t);
  await setup.fake.configure({ fixture: 'success.jsonl', stderr: `token ${CUT_SECRET}`, resultJson: { summary: 'ok' } });
  // The engine never runs here, so the file is what a killed orchestrator leaves behind.
  setup.ctx.mask = (text) => text.replaceAll(CUT_SECRET, '***').replaceAll('c-1', '###');
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.sessionId, 'c-1', 'the parser reads the line as it is');
  const log = await readFile(join(setup.runDir, 'agent.log'), 'utf8');
  assert.match(log, /token \*\*\*/);
  assert.ok(!log.includes(CUT_SECRET), log);
  assert.ok(!log.includes('c-1') && log.includes('###'), 'the lines of stdout are masked too');
});

test('TC-1374 silence while a tool of the agent runs is not a stall, and silence after it ended is one', async (t) => {
  const setup = await setupRun(t);
  const recorded = (await readFile(join(FIXTURES, '..', '2026.11.22-e9042b2', 'edit-run.jsonl'), 'utf8')).split('\n');
  const end = recorded.findIndex((line) => line.includes('"subtype":"completed"'));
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
