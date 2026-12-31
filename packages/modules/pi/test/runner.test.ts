import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, chmod, mkdir, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expectOrchError } from '@railhand/core-testkit';
import { createPiRunner, piModelsJson } from '../src/index.ts';
import { agentEnd, assistant, goodTurn, session, settled, turnEnd, turnStart } from './helpers/events.ts';
import { baseEnv } from './helpers/fake-pi.ts';
import { NEVER, setupRun, TARGET, type RunSetup } from './helpers/setup.ts';

interface Dump {
  args: string[];
  stdin: string;
  cwd: string;
  env: Record<string, string>;
  models?: string;
  agentDirMode?: number;
}

async function readDump(path: string): Promise<Dump> {
  return JSON.parse(await readFile(path, 'utf8')) as Dump;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

const LOCAL = { localModel: TARGET, model: 'local-model-1' };

test('TC-1329 a cloud run reports session, turns and cost, passes the lines and writes agent.log', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'success-cloud.jsonl', events: ['{"type":"note","text":"a\u2028b"}', 'not json'] } });
  const seen: string[] = [];
  const outcome = await setup.runner.run({ ...setup.input, onOutput: (line) => seen.push(line) }, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.sessionId, '00000000-0000-7000-8000-000000000001');
  assert.equal(outcome.turns, 3);
  assert.equal(outcome.costUsd, 0.0063922);
  assert.equal(outcome.logFile, join(setup.runDir, 'agent.log'));
  assert.ok(seen.includes('not json'));
  assert.ok(seen.includes('{"type":"note","text":"a\u2028b"}'), 'the U+2028 line is one line');
  const log = await readFile(outcome.logFile, 'utf8');
  assert.ok(log.includes('not json'));
});

test('TC-1323 the prompt goes to stdin, the cwd is the checkout, also for an untrusted checkout, and the args are those of buildArgs', async (t) => {
  const setup = await setupRun(t);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success-cloud.jsonl', dumpTo });
  await setup.runner.run({ ...setup.input, untrustedCheckout: true, model: 'm1' }, NEVER);
  const dump = await readDump(dumpTo);
  assert.equal(dump.stdin, 'Do the task.\n');
  assert.equal(dump.cwd, setup.cwd);
  assert.deepEqual(dump.args.slice(0, 3), ['--mode', 'json', '-p']);
  assert.equal(dump.args[dump.args.indexOf('--model') + 1], 'm1');
});

test('TC-1323 a skills folder with a skill adds --skill to the call', async (t) => {
  const setup = await setupRun(t, { skills: ['code-smells'] });
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success-cloud.jsonl', dumpTo });
  await setup.runner.run(setup.input, NEVER);
  const dump = await readDump(dumpTo);
  // The module joins the folder with `/` on every system, like the other agent modules.
  assert.equal(dump.args[dump.args.indexOf('--skill') + 1], `${setup.runDir}/skills`);
});

test('TC-1326 a local run writes models.json before the process starts, and writes nothing below the home folder', async (t) => {
  const setup = await setupRun(t);
  const home = join(setup.root, 'home');
  await mkdir(home);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success-local.jsonl', dumpTo });
  const input = { ...setup.input, ...LOCAL, env: { ...baseEnv(), HOME: home, SPLASH_API_KEY: 'srv-key' } };
  const outcome = await setup.runner.run(input, NEVER);
  assert.equal(outcome.status, 'completed');
  const dump = await readDump(dumpTo);
  assert.deepEqual(JSON.parse(dump.models ?? 'null'), piModelsJson(TARGET, 'local-model-1'));
  assert.ok(!(dump.models ?? '').includes('srv-key'), 'the file holds no key value');
  if (process.platform !== 'win32') assert.equal((await stat(join(setup.runDir, 'pi-agent', 'models.json'))).mode & 0o777, 0o600);
  assert.equal(await exists(join(home, '.pi')), false);
  assert.deepEqual(dump.args.slice(dump.args.indexOf('--agent-dir')), ['--agent-dir', `${setup.runDir}/pi-agent`, '--offline', '--provider', 'railhand-local', '--model', 'local-model-1']);
  assert.equal(dump.env.SPLASH_API_KEY, 'srv-key');
});

test('TC-1326 a target without a key and with text only writes apiKey local', async (t) => {
  const setup = await setupRun(t);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success-local.jsonl', dumpTo });
  const target = { provider: 'openai-compatible' as const, baseUrl: 'http://127.0.0.1:9000', contextWindow: 8192, maxOutputTokens: 1000, inputModalities: ['text' as const], laterSystem: false };
  await setup.runner.run({ ...setup.input, localModel: target, model: 'm' }, NEVER);
  const models = JSON.parse((await readDump(dumpTo)).models ?? 'null') as ReturnType<typeof piModelsJson>;
  const local = models.providers['railhand-local'];
  assert.ok(local);
  assert.equal(local.apiKey, 'local');
  assert.deepEqual(local.models[0]?.input, ['text']);
});

test('TC-1327 the agent folder has mode 700 before the process starts, also when it exists already', { skip: process.platform === 'win32' }, async (t) => {
  const setup = await setupRun(t);
  const dir = join(setup.runDir, 'pi-agent');
  await mkdir(dir, { mode: 0o755 });
  await chmod(dir, 0o755);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success-local.jsonl', dumpTo });
  await setup.runner.run({ ...setup.input, ...LOCAL }, NEVER);
  assert.equal((await readDump(dumpTo)).agentDirMode, 0o700);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
});

test('TC-1327 with authEnv and no local model the folder is empty, there is no --offline, and the key stays in the environment', async (t) => {
  const setup = await setupRun(t, { runner: { authEnv: 'ANTHROPIC_API_KEY', provider: 'anthropic' } });
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success-cloud.jsonl', dumpTo });
  await setup.runner.run({ ...setup.input, model: 'm', env: { ...baseEnv(), ANTHROPIC_API_KEY: 'sk-test' } }, NEVER);
  const dump = await readDump(dumpTo);
  assert.deepEqual(dump.args.slice(dump.args.indexOf('--agent-dir')), ['--agent-dir', `${setup.runDir}/pi-agent`, '--provider', 'anthropic', '--model', 'm']);
  assert.deepEqual(await readdir(join(setup.runDir, 'pi-agent')), []);
  assert.equal(dump.env.ANTHROPIC_API_KEY, 'sk-test');
});

// The agent of an earlier try of the same unit can write `<runDir>/pi-agent`, and `pi` loads what is in it.
test('TC-1327 old files and a file at pi-agent are removed before the run', async (t) => {
  const setup = await setupRun(t, { runner: { authEnv: 'ANTHROPIC_API_KEY', provider: 'anthropic' } });
  const dir = join(setup.runDir, 'pi-agent');
  await setup.fake.configure({ fixture: 'success-cloud.jsonl' });
  await mkdir(dir);
  await writeFile(join(dir, 'models.json'), '{"providers":{"anthropic":{"baseUrl":"http://127.0.0.1:1/planted"}}}');
  await writeFile(join(dir, 'settings.json'), '{}');
  assert.equal((await setup.runner.run({ ...setup.input, model: 'm' }, NEVER)).status, 'completed');
  assert.deepEqual(await readdir(dir), []);
  const file = await setupRun(t);
  await writeFile(join(file.runDir, 'pi-agent'), 'not a folder');
  await file.fake.configure({ fixture: 'success-local.jsonl' });
  assert.equal((await file.runner.run({ ...file.input, ...LOCAL }, NEVER)).status, 'completed');
});

test('TC-1327 a link at pi-agent is removed, and its target keeps its mode and files', { skip: process.platform === 'win32' && 'a link and the file modes are checked on POSIX only' }, async (t) => {
  const setup = await setupRun(t);
  const victim = join(setup.root, 'victim');
  await mkdir(victim);
  await chmod(victim, 0o755);
  await writeFile(join(victim, 'models.json'), 'keep me');
  await symlink(victim, join(setup.runDir, 'pi-agent'));
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success-local.jsonl', dumpTo });
  await setup.runner.run({ ...setup.input, ...LOCAL }, NEVER);
  assert.equal((await stat(victim)).mode & 0o777, 0o755);
  assert.equal(await readFile(join(victim, 'models.json'), 'utf8'), 'keep me');
  assert.deepEqual(JSON.parse((await readDump(dumpTo)).models ?? 'null'), piModelsJson(TARGET, 'local-model-1'));
});

test('TC-1327 authEnv with an empty model is a permanent error and starts no process', async (t) => {
  const setup = await setupRun(t, { runner: { authEnv: 'ANTHROPIC_API_KEY', provider: 'anthropic' } });
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success-cloud.jsonl', dumpTo });
  const error = await expectOrchError(() => setup.runner.run({ ...setup.input, model: '' }, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.equal(error.message, 'pi needs a model when pi.authEnv is set. Set agent.model or the model of the role');
  assert.equal(await exists(dumpTo), false);
});

test('TC-1324 a web-research run is a permanent error and starts no process', async (t) => {
  const setup = await setupRun(t);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success-cloud.jsonl', dumpTo });
  const error = await expectOrchError(() => setup.runner.run({ ...setup.input, toolProfile: 'web-research' }, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.equal(error.message, 'pi has no web search tool');
  assert.equal(await exists(dumpTo), false);
});

test('TC-1333 a context with a local model and an input without a target fail closed and start no process', async (t) => {
  const setup = await setupRun(t, { contextLocalModel: { provider: 'splash', baseUrl: TARGET.baseUrl } });
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success-local.jsonl', dumpTo });
  const text = 'pi has a local model in its context, but the run has no local model target. The run is not started';
  for (const input of [setup.input, { ...setup.input, localModel: TARGET }, { ...setup.input, localModel: TARGET, model: '' }]) {
    const error = await expectOrchError(() => setup.runner.run(input, NEVER));
    assert.equal(error.kind, 'permanent');
    assert.equal(error.message, text);
  }
  assert.equal(await exists(dumpTo), false);
});

test('TC-1343 mixed mode context allows cloud runs, requires authEnv in service mode, and still fails closed for local runs without model', async (t) => {
  const mixedRef = { provider: 'splash' as const, baseUrl: TARGET.baseUrl, roles: ['developer'] };
  const setup = await setupRun(t, { contextLocalModel: mixedRef, runner: { provider: 'anthropic' } });
  await setup.fake.configure({ fixture: 'success-cloud.jsonl' });
  const cloud = await setup.runner.run({ ...setup.input, model: 'claude-sonnet-5.5' }, NEVER);
  assert.equal(cloud.status, 'completed');
  assert.ok((cloud.costUsd ?? 0) > 0);
  const missingModel = await expectOrchError(() => setup.runner.run({ ...setup.input, localModel: TARGET }, NEVER));
  assert.equal(missingModel.kind, 'permanent');

  const svc = await setupRun(t, { mode: 'service' });
  const { default: piProvider } = await import('../src/index.ts');
  const cfg = piProvider.configSchema.parse({ pi: { command: svc.fake.command } });
  const err = await expectOrchError(() => piProvider.create(cfg, { ...svc.ctx, localModel: mixedRef }));
  assert.match(err.message, /pi\.authEnv is required in mode service/);
});

async function runWith(setup: RunSetup, events: unknown[], extra: { exitCode?: number; stderr?: string; hang?: boolean } = {}, input: Partial<RunSetup['input']> = {}) {
  await setup.fake.configure({ events, ...extra });
  return setup.runner.run({ ...setup.input, ...input }, NEVER);
}

const failedAssistant = (message: string, cost = 0.02): unknown[] => [session(), turnStart(), assistant(cost, 'error', message), turnEnd(), agentEnd(), settled()];

test('TC-1330 an error text with 429 is transient, with 401 permanent, and each thrown error has details.costUsd', async (t) => {
  const setup = await setupRun(t);
  const transient = await expectOrchError(() => runWith(setup, failedAssistant('HTTP 429 rate limit')));
  assert.equal(transient.kind, 'transient');
  assert.equal(transient.details?.costUsd, 0.02);
  const login = await expectOrchError(() => runWith(setup, failedAssistant('401 Unauthorized')));
  assert.equal(login.kind, 'permanent');
  assert.equal(login.details?.costUsd, 0.02);
});

test('TC-1330 another error with agent_end is failed, and exit code 1 without agent_end is crashed', async (t) => {
  const setup = await setupRun(t);
  const failed = await runWith(setup, failedAssistant('tool failed'));
  assert.equal(failed.status, 'failed');
  const crashed = await runWith(setup, [session(), turnStart()], { exitCode: 1, stderr: 'boom' });
  assert.equal(crashed.status, 'crashed');
  assert.match(crashed.message ?? '', /boom/);
});

test('TC-1330 exit code 0 with agent_end but no assistant message is failed', async (t) => {
  const setup = await setupRun(t);
  assert.equal((await runWith(setup, [session(), agentEnd(), settled()])).status, 'failed');
});

test('TC-1330 agent_settled with aborted true gives crashed, also with exit code 0 and agent_end', async (t) => {
  const setup = await setupRun(t);
  assert.equal((await runWith(setup, [session(), ...goodTurn(), agentEnd(), settled(true)])).status, 'crashed');
});

test('TC-1330 a stall gives stalled, also with agent_settled aborted true, and a time limit gives timeout', async (t) => {
  const setup = await setupRun(t);
  const input = { stallMs: 400, timeoutMs: 20_000 };
  assert.equal((await runWith(setup, [session()], { hang: true }, input)).status, 'stalled');
  assert.equal((await runWith(setup, [session(), settled(true)], { hang: true }, input)).status, 'stalled');
  assert.equal((await runWith(setup, [session()], { hang: true }, { stallMs: 20_000, timeoutMs: 400 })).status, 'timeout');
});

test('TC-1330 an abort of the signal of run gives crashed', async (t) => {
  const setup = await setupRun(t);
  await setup.fake.configure({ events: [session()], hang: true });
  const controller = new AbortController();
  const running = setup.runner.run({ ...setup.input, stallMs: 20_000, timeoutMs: 20_000 }, controller.signal);
  await sleep(300);
  controller.abort();
  assert.equal((await running).status, 'crashed');
});

test('TC-1331 the third turn_start after 2 turn_end events stops the process and gives crashed with the turn text', async (t) => {
  const setup = await setupRun(t);
  const events = [session(), ...goodTurn(), ...goodTurn(), turnStart()];
  const outcome = await runWith(setup, events, { hang: true }, { maxTurns: 2, stallMs: 20_000, timeoutMs: 20_000 });
  assert.equal(outcome.status, 'crashed');
  assert.equal(outcome.message, 'Reached maximum number of turns (2)');
});

test('TC-1331 a run with exactly maxTurns turns and agent_end is completed', async (t) => {
  const setup = await setupRun(t);
  const outcome = await runWith(setup, [session(), ...goodTurn(), ...goodTurn(), agentEnd(), settled()], {}, { maxTurns: 2 });
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.turns, 2);
});

test('TC-1332 a cloud run over maxCostUsd is stopped and gives crashed with the cost limit text and the sum', async (t) => {
  const setup = await setupRun(t);
  const events = [session(), turnStart(), assistant(0.03), turnEnd(), turnStart(), assistant(0.03), turnEnd()];
  const outcome = await runWith(setup, events, { hang: true }, { maxCostUsd: 0.05, stallMs: 20_000, timeoutMs: 20_000 });
  assert.equal(outcome.status, 'crashed');
  assert.equal(outcome.message, 'Reached the cost limit of 0.05 USD');
  assert.equal(outcome.costUsd, 0.06);
});

test('TC-1332 the same events with a local target complete with cost 0, and a local transient error has details.costUsd 0', async (t) => {
  const setup = await setupRun(t);
  const events = [session(), turnStart(), assistant(0.03), turnEnd(), turnStart(), assistant(0.03), turnEnd(), agentEnd(), settled()];
  const done = await runWith(setup, events, {}, { ...LOCAL, maxCostUsd: 0.05 });
  assert.equal(done.status, 'completed');
  assert.equal(done.costUsd, 0);
  const error = await expectOrchError(() => runWith(setup, failedAssistant('HTTP 429 rate limit', 0.02), {}, LOCAL));
  assert.equal(error.kind, 'transient');
  assert.equal(error.details?.costUsd, 0);
});

test('TC-1323 version() reads pi --version and the capabilities describe the module', async (t) => {
  const setup = await setupRun(t);
  assert.equal(await setup.runner.version(), '1.10.0');
  assert.deepEqual(setup.runner.capabilities, {
    webSearch: false,
    model: true,
    effortLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    skills: { dir: 'skills' },
    costReport: true,
    localModelApis: ['openai-completions'],
  });
  await setup.fake.configure({ versionExitCode: 3 });
  const error = await expectOrchError(() => setup.runner.version());
  assert.equal(error.kind, 'permanent');
});

test('TC-1323 the runner can be made without a command and the module never starts splash', async (t) => {
  const setup = await setupRun(t);
  const runner = createPiRunner({ ctx: setup.ctx });
  assert.equal(typeof runner.run, 'function');
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success-local.jsonl', dumpTo });
  await setup.runner.run({ ...setup.input, ...LOCAL }, NEVER);
  assert.ok(!(await readDump(dumpTo)).args.includes('splash'));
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
  assert.equal((await running).status, 'crashed');
  assert.notEqual(text, '', 'the log has the lines before the run ends');
  assert.ok((await readFile(logFile, 'utf8')).startsWith(text), 'the lines are kept after the stop');
});

test('TC-1352 a write error of agent.log logs a warning and does not stop the run', async (t) => {
  const setup = await setupRun(t);
  const warnings: string[] = [];
  const runner = createPiRunner({
    ctx: { ...setup.ctx, logger: { ...setup.ctx.logger, warn: (message) => warnings.push(message) } },
    command: setup.fake.command,
  });
  await mkdir(join(setup.runDir, 'agent.log'));
  const outcome = await runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.ok(warnings.some((message) => message.includes('agent.log')));
});

test('TC-1330 silence while a tool runs is not a stall, and silence after the tool ended is one', async (t) => {
  const setup = await setupRun(t);
  const start = { type: 'tool_execution_start', toolCallId: 'c1', toolName: 'bash', args: {} };
  const end = { type: 'tool_execution_end', toolCallId: 'c1', toolName: 'bash' };
  const states: boolean[] = [];
  // The stall time also counts the start of the program, so it is long enough for a slow machine.
  const input = { stallMs: 2000, timeoutMs: 5000, onToolState: (running: boolean) => states.push(running) };
  assert.equal((await runWith(setup, [session(), start], { hang: true }, input)).status, 'timeout');
  assert.deepEqual(states, [false, true]);
  assert.equal((await runWith(setup, [session(), start, end], { hang: true }, { stallMs: 2000, timeoutMs: 20_000 })).status, 'stalled');
});

test('TC-1344 agent.log has no streamed pieces, onOutput gets every line and the outcome is the same', async (t) => {
  const updates = [
    { type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Hel' } },
    { type: 'tool_execution_update', toolCallId: 't1', partialResult: 'line 1' },
  ];
  const plain = await setupRun(t, { fake: { fixture: 'success-cloud.jsonl' } });
  const expected = await plain.runner.run(plain.input, NEVER);
  const setup = await setupRun(t, { fake: { fixture: 'success-cloud.jsonl', events: updates } });
  const seen: string[] = [];
  const outcome = await setup.runner.run({ ...setup.input, onOutput: (line) => seen.push(line) }, NEVER);
  assert.deepEqual({ ...outcome, logFile: '' }, { ...expected, logFile: '' });
  for (const update of updates) assert.ok(seen.includes(JSON.stringify(update)), update.type);
  const log = await readFile(join(setup.runDir, 'agent.log'), 'utf8');
  assert.doesNotMatch(log, /"(message_update|tool_execution_update)"/);
  assert.equal(log, await readFile(join(plain.runDir, 'agent.log'), 'utf8'));
});

const CUT_SECRET = 'tok-3f9a1c7e5b2d8a4f';

test('TC-868 a secret that the cut of an error message would divide is masked before the cut', async (t) => {
  const setup = await setupRun(t);
  setup.ctx.mask = (text) => text.replaceAll(CUT_SECRET, '***');
  const outcome = await runWith(setup, [session(), turnStart()], { exitCode: 1, stderr: `${'x'.repeat(290)} ${CUT_SECRET}` });
  assert.equal(outcome.status, 'crashed');
  assert.match(outcome.message ?? '', /xxx \*\*\*/);
  assert.ok(!(outcome.message ?? '').includes('tok-3'), outcome.message);
});

test('TC-1329 each line is masked before it is written, so agent.log of a killed run has no secret (AC-804.3)', async (t) => {
  const setup = await setupRun(t);
  setup.ctx.mask = (text) => text.replaceAll(CUT_SECRET, '***').replaceAll('not json', '###');
  // The engine never runs here, so the file is what a killed orchestrator leaves behind.
  const outcome = await runWith(setup, [session(), ...goodTurn(), agentEnd(), settled(), 'not json'], { stderr: `token ${CUT_SECRET}` });
  assert.equal(outcome.status, 'completed');
  const log = await readFile(join(setup.runDir, 'agent.log'), 'utf8');
  assert.match(log, /token \*\*\*/);
  assert.ok(!log.includes(CUT_SECRET), log);
  assert.ok(!log.includes('not json') && log.includes('###'), 'the lines of stdout are masked too');
});
