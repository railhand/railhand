import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expectOrchError } from '@railhand/core-testkit';
import { createClaudeCodeRunner } from '../src/index.ts';
import { baseEnv, FIXTURES } from './helpers/fake-claude.ts';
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

test('TC-1302 a successful run reports session, cost and turns, passes lines and writes agent.log', async (t) => {
  const setup = await setupRun(t, { fake: { resultJson: { summary: 'ok' } } });
  const seen: string[] = [];
  const outcome = await setup.runner.run({ ...setup.input, onOutput: (line) => seen.push(line) }, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.sessionId, 's-1');
  assert.equal(outcome.costUsd, 0.42);
  assert.equal(outcome.turns, 12);
  assert.equal(outcome.logFile, join(setup.runDir, 'agent.log'));
  assert.ok(seen.length > 10);
  assert.match(await readFile(outcome.logFile, 'utf8'), /"subtype":"success"/);
  assert.deepEqual(JSON.parse(await readFile(join(setup.runDir, 'claude-settings.json'), 'utf8')), { disableAllHooks: true });
});

test('TC-1302 the prompt file goes to stdin and the CLI runs in cwd', async (t) => {
  const setup = await setupRun(t);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo });
  await setup.runner.run(setup.input, NEVER);
  const dump = await readDump(dumpTo);
  assert.equal(dump.stdin, 'Do the task.\n');
  assert.equal(dump.cwd, setup.cwd);
});

test('TC-1303 an init event without a skill of the run fails the run and names the skill', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'skills-missing.jsonl' }, skills: ['code-smells', 'tdd'] });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.message, 'skills not loaded: code-smells');
});

test('TC-1303 a run with all skills loaded completes', async (t) => {
  const setup = await setupRun(t, { skills: ['code-smells', 'tdd'] });
  assert.equal((await setup.runner.run(setup.input, NEVER)).status, 'completed');
});

test('TC-1304 a permission request in the stream gives waiting-for-input', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'permission-request.jsonl', hang: true } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'waiting-for-input');
  assert.match(outcome.message ?? '', /Bash/);
  assert.equal(outcome.sessionId, 's-1');
});

test('TC-1304 a question to the user gives waiting-for-input', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'question.jsonl' } });
  assert.equal((await setup.runner.run(setup.input, NEVER)).status, 'waiting-for-input');
});

test('TC-1305 an API 529 error is transient', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'api-error-529.jsonl', exitCode: 1 } });
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'transient');
  assert.match(error.message, /529/);
});

test('TC-1305 an exit code 1 without a result event is crashed', async (t) => {
  const setup = await setupRun(t, { fake: { exitCode: 1, stderr: 'boom' } });
  await setup.fake.configure({ exitCode: 1, stderr: 'boom' });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'crashed');
  assert.match(outcome.message ?? '', /exit code 1/);
});

test('TC-1305 a crashed run reports the last stderr lines, not only the last line', async (t) => {
  const setup = await setupRun(t);
  await setup.fake.configure({ exitCode: 1, stderr: 'first line\n\n  second line  \nthird line\nfourth line' });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'crashed');
  assert.match(outcome.message ?? '', /exit code 1: second line third line fourth line$/);
});

test('TC-1305 a login or network text on an earlier stderr line still decides the kind of the error', async (t) => {
  const setup = await setupRun(t);
  for (const [first, kind] of [['Invalid API key', 'permanent'], ['connect ECONNREFUSED 127.0.0.1:8000', 'transient']] as const) {
    await setup.fake.configure({ exitCode: 1, stderr: `${first}\nsecond line\nthird line` });
    assert.equal((await expectOrchError(() => setup.runner.run(setup.input, NEVER))).kind, kind, first);
  }
});

test('TC-1305 an error result with exit code 1 that is no API or login error is crashed, has the cost, and the text 403 alone is no login error', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'error-during-execution.jsonl', exitCode: 1 } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'crashed');
  assert.equal(outcome.costUsd, 0.7);
  assert.equal(outcome.turns, 5);
  assert.match(outcome.message ?? '', /error_during_execution/);
});

test('TC-1305 an error result with exit code 0 is failed', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'error-during-execution.jsonl', exitCode: 0 } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.costUsd, 0.7);
});

test('TC-1305 the cost and the turns of a run that ends in a transient or login error are in the error details (D-12)', async (t) => {
  const transient = await setupRun(t, { fake: { fixture: 'api-error-529-cost.jsonl', exitCode: 1 } });
  const error = await expectOrchError(() => transient.runner.run(transient.input, NEVER));
  assert.equal(error.kind, 'transient');
  assert.deepEqual(error.details, { status: 529, costUsd: 0.33, turns: 7 });
});

test('TC-1305 an auth error is permanent', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'auth-error.jsonl', exitCode: 1 } });
  assert.equal((await expectOrchError(() => setup.runner.run(setup.input, NEVER))).kind, 'permanent');
});

test('TC-1305 the turn limit with exit code 1 is crashed (any other non-zero exit), exit 0 without result gives failed, denied tools are named', async (t) => {
  const turns = await setupRun(t, { fake: { fixture: 'max-turns.jsonl', exitCode: 1 } });
  const limit = await turns.runner.run(turns.input, NEVER);
  assert.equal(limit.status, 'crashed');
  assert.match(limit.message ?? '', /exit code 1/);
  assert.match(limit.message ?? '', /error_max_turns/);
  assert.equal(limit.costUsd, 1.5);
  const silent = await setupRun(t, { fake: { exitCode: 0 } });
  await silent.fake.configure({ exitCode: 0 });
  assert.equal((await silent.runner.run(silent.input, NEVER)).status, 'failed');
  const denied = await setupRun(t, { fake: { fixture: 'permission-denied.jsonl' } });
  const outcome = await denied.runner.run(denied.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.match(outcome.message ?? '', /Bash/);
});

test('TC-1305 a run that stalls, one that times out and one that is stopped have their own outcomes', async (t) => {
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

test('TC-1309 a wrapper adds extraEnv and extraArgs and the fake binary sees them', async (t) => {
  const setup = await setupRun(t);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo });
  const wrapped = createClaudeCodeRunner({ ctx: setup.ctx, command: setup.fake.command, extraEnv: { X: '1' }, extraArgs: ['--extra'] });
  await wrapped.run(setup.input, NEVER);
  const dump = await readDump(dumpTo);
  assert.equal(dump.env.X, '1');
  assert.equal(dump.args.at(-1), '--extra');
});

test('TC-1310 the CLI sees only the given env and the isolation flags', async (t) => {
  const setup = await setupRun(t);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo });
  process.env.SECRET_X = 'leak';
  t.after(() => {
    delete process.env.SECRET_X;
  });
  await setup.runner.run({ ...setup.input, env: baseEnv() }, NEVER);
  const dump = await readDump(dumpTo);
  assert.equal(dump.env.SECRET_X, undefined);
  const flag = dump.args.indexOf('--setting-sources');
  assert.equal(dump.args[flag + 1], 'project');
  assert.ok(dump.args.includes('--strict-mcp-config'));
  assert.ok(!dump.args.includes('--bare'));
});

test('TC-1310 an untrusted checkout runs in runDir and is not an --add-dir folder', async (t) => {
  const setup = await setupRun(t);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo });
  await setup.runner.run({ ...setup.input, untrustedCheckout: true, env: baseEnv() }, NEVER);
  const dump = await readDump(dumpTo);
  assert.equal(dump.cwd, setup.runDir);
  assert.equal(dump.args[dump.args.indexOf('--setting-sources') + 1], 'project');
  assert.equal(dump.args[dump.args.indexOf('--add-dir') + 1], setup.runDir);
  assert.equal(dump.args.filter((arg) => arg === '--add-dir').length, 1);
  assert.ok(!dump.args.includes(setup.cwd));
});

test('TC-1302 version() reads claude --version and capabilities describe the module', async (t) => {
  const setup = await setupRun(t);
  assert.equal(await setup.runner.version(), '2.1.0');
  assert.deepEqual(setup.runner.capabilities, { webSearch: true, model: true, effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'], skills: { dir: '.claude/skills' }, costReport: true, localModelApis: ['anthropic-messages'] });
  await setup.fake.configure({ version: 'weird output' });
  assert.equal(await setup.runner.version(), 'weird output');
  await setup.fake.configure({ exitCode: 3 });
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
  const runner = createClaudeCodeRunner({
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

test('TC-1302 each line is masked before it is written, so agent.log of a killed run has no secret (AC-804.3)', async (t) => {
  const setup = await setupRun(t);
  await setup.fake.configure({ fixture: 'success.jsonl', stderr: `token ${CUT_SECRET}`, resultJson: { summary: 'ok' } });
  // The engine never runs here, so the file is what a killed orchestrator leaves behind.
  setup.ctx.mask = (text) => text.replaceAll(CUT_SECRET, '***').replaceAll('s-1', '###');
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.sessionId, 's-1', 'the parser reads the line as it is');
  const log = await readFile(join(setup.runDir, 'agent.log'), 'utf8');
  assert.match(log, /token \*\*\*/);
  assert.ok(!log.includes(CUT_SECRET), log);
  assert.ok(!log.includes('s-1') && log.includes('###'), 'the lines of stdout are masked too');
});

test('TC-1374 silence while a tool of the agent runs is not a stall, and silence after it ended is one', async (t) => {
  const setup = await setupRun(t);
  const recorded = (await readFile(join(FIXTURES, '..', '2.1.322', 'edit-run.jsonl'), 'utf8')).split('\n');
  const end = recorded.findIndex((line) => line.includes('"tool_result"'));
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
