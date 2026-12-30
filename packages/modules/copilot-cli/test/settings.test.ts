import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildAgentRunInput, expectOrchError } from '@railhand/core-testkit';
import provider, { buildArgs, parseStream } from '../src/index.ts';
import { decideOutcome, type Finished } from '../src/outcome.ts';
import { NEVER, setupRun } from './helpers/setup.ts';

// Settings of the config block that follow changes of the CLI without a code change (AC-1308.1, AC-1308.2).

function errorRun(type: string, message: string, exitCode: number): Finished {
  const error = JSON.stringify({ type: 'session.error', data: { errorType: type, message } });
  return { summary: parseStream([error]), exitCode, timedOut: false, aborted: false };
}

test('TC-1315 the block refuses a pattern that is not a regular expression and a tool profile that does not exist', () => {
  assert.throws(() => provider.configSchema.parse({ copilotCli: { authPatterns: ['('] } }), /regular expression/);
  assert.throws(() => provider.configSchema.parse({ copilotCli: { transientPatterns: ['x'.repeat(201)] } }));
  assert.throws(() => provider.configSchema.parse({ copilotCli: { toolFlags: { 'no-such-profile': ['--x'] } } }));
  const parsed = provider.configSchema.parse({ copilotCli: { toolFlags: { 'read-only': ['--deny-tool', 'shell'] }, authPatterns: ['sign in'], transientPatterns: ['try later'] } });
  assert.deepEqual(parsed.copilotCli.toolFlags, { 'read-only': ['--deny-tool', 'shell'] });
  assert.equal(provider.configSchema.parse({}).copilotCli.toolFlags, undefined);
});

test('TC-1315 the flags of a tool profile can be replaced by the config', () => {
  const input = buildAgentRunInput({ runDir: '/work/run', cwd: '/work/checkout', toolProfile: 'read-only' });
  const replaced = buildArgs(input, { toolFlags: { 'read-only': ['--deny-tool', 'shell', '--deny-tool', 'write'] } });
  const first = replaced.indexOf('--deny-tool');
  assert.deepEqual(replaced.slice(first, first + 4), ['--deny-tool', 'shell', '--deny-tool', 'write']);
  assert.ok(!replaced.includes('--allow-tool'));
  const kept = buildArgs({ ...input, toolProfile: 'edit-build' }, { toolFlags: { 'read-only': ['--x'] } });
  assert.ok(kept.includes('--allow-all-tools'));
});

test('TC-1315 an extra login pattern and an extra transient pattern change the kind of the error', () => {
  const plain = decideOutcome(errorRun('query', 'Please sign in again', 1));
  assert.ok('outcome' in plain && plain.outcome.status === 'failed');
  const auth = decideOutcome(errorRun('query', 'Please sign in again', 1), { authPatterns: [/sign in/i], transientPatterns: [] });
  assert.ok('error' in auth && auth.error.kind === 'permanent');
  const busy = decideOutcome(errorRun('query', 'The service is busy, try later', 1), { authPatterns: [], transientPatterns: [/try later/i] });
  assert.ok('error' in busy && busy.error.kind === 'transient');
  const stderrBusy = decideOutcome({ summary: parseStream([]), exitCode: 1, timedOut: false, aborted: false, lastErrorLine: 'The service is busy, try later' }, { authPatterns: [], transientPatterns: [/try later/i] });
  assert.ok('error' in stderrBusy && stderrBusy.error.kind === 'transient');
  const stderrModel = decideOutcome({ summary: parseStream([]), exitCode: 1, timedOut: false, aborted: false, lastErrorLine: 'The model gpt-99 is not available' });
  assert.ok('error' in stderrModel && stderrModel.error.kind === 'permanent');
});

test('TC-1315 the module passes tool flags, patterns and extra arguments of the config to the run', async (t) => {
  const setup = await setupRun(t);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'edit-run.jsonl', dumpTo });
  const config = provider.configSchema.parse({ copilotCli: { command: setup.fake.command, toolFlags: { 'edit-build': ['--allow-tool', 'shell(npm:*)'] }, extraArgs: ['--extra'] } });
  const runner = (await provider.create(config, setup.ctx)).adapters[0]?.adapter as typeof setup.runner;
  await runner.run({ ...setup.input, toolProfile: 'edit-build' }, NEVER);
  const dump = JSON.parse(await readFile(dumpTo, 'utf8')) as { args: string[] };
  assert.ok(dump.args.includes('shell(npm:*)'));
  assert.ok(!dump.args.includes('--allow-all-tools'));
  assert.equal(dump.args.at(-1), '--extra');
});

test('TC-1315 a transient pattern of the config is checked before the built-in rules', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: join(import.meta.dirname, 'fixtures', '1.0.122', 'model-unavailable.jsonl'), exitCode: 1 } });
  const config = provider.configSchema.parse({ copilotCli: { command: setup.fake.command, transientPatterns: ['is not available'] } });
  const runner = (await provider.create(config, setup.ctx)).adapters[0]?.adapter as typeof setup.runner;
  const error = await expectOrchError(() => runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'transient');
});

/** The kind of a thrown error, or the status of an outcome. */
function result(done: Finished): string {
  const decision = decideOutcome(done);
  return 'error' in decision ? `error:${decision.error.kind}` : decision.outcome.status;
}

/** A failed process without a stream error, with this text on stderr. */
function stderrRun(text: string): Finished {
  return { summary: parseStream([]), exitCode: 1, timedOut: false, aborted: false, lastErrorLine: text };
}

test('TC-1305 an unknown error near the word model is not a model problem', () => {
  for (const text of [
    'Failed to get response from the AI model; retried 5 times (total retry wait time: 6.05 seconds) Last error: Unknown error',
    'The request to the model failed with an unknown error',
  ]) {
    assert.equal(result(errorRun('query', text, 1)), 'failed', text);
    assert.equal(result(stderrRun(text)), 'crashed', text);
  }
  for (const text of ['Execution failed: Model "gpt-99" is not available.', 'Model gpt-99 was not found', 'The model gpt-99 does not exist', 'The model gpt-99 is unknown', 'Unknown model: gpt-99']) {
    assert.equal(result(errorRun('query', text, 1)), 'error:permanent', text);
    assert.equal(result(stderrRun(text)), 'error:permanent', text);
  }
});

test('TC-1305 a rate limit text and a network problem are transient, in session.error and on stderr', () => {
  for (const text of [
    'Sorry, you have hit a rate limit. Please try again later.',
    'The service is temporarily unavailable',
    'Execution failed: TypeError: fetch failed (ECONNRESET)',
    'getaddrinfo ENOTFOUND api.yourcompany.example',
    'connect ECONNREFUSED 127.0.0.1:1',
    'socket hang up',
    'Request timed out.',
    `${'x'.repeat(400)} fetch failed`,
  ]) {
    assert.equal(result(errorRun('query', text, 1)), 'error:transient', text);
    assert.equal(result(stderrRun(text)), 'error:transient', text);
  }
  const long = decideOutcome(errorRun('query', `${'x'.repeat(400)} fetch failed`, 1));
  assert.ok('error' in long && long.error.message.length < 340, 'the message of a long text is cut');
});
