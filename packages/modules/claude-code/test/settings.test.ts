import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expectOrchError } from '@railhand/core-testkit';
import provider, { buildArgs } from '../src/index.ts';
import { decideOutcome } from '../src/outcome.ts';
import type { Finished } from '../src/outcome.ts';
import { parseStream } from '../src/index.ts';
import { NEVER, setupRun } from './helpers/setup.ts';

// Settings of the config block that follow changes of the CLI without a code change (AC-1308.1 to AC-1308.3).

function errorRun(text: string, exitCode: number): Finished {
  const init = JSON.stringify({ type: 'system', subtype: 'init', session_id: 's-1', skills: [] });
  const result = JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 1, result: text, session_id: 's-1', total_cost_usd: 0.1 });
  return { summary: parseStream([init, result]), exitCode, timedOut: false, aborted: false, expectedSkills: [] };
}

test('TC-1315 the block refuses --bare in extraArgs, a pattern that is not a regular expression and a tool profile that does not exist', () => {
  assert.throws(() => provider.configSchema.parse({ claudeCode: { extraArgs: ['--bare'] } }), /--bare/);
  assert.throws(() => provider.configSchema.parse({ claudeCode: { extraArgs: ['--bare=true'] } }), /--bare/);
  assert.throws(() => provider.configSchema.parse({ claudeCode: { authPatterns: ['('] } }), /regular expression/);
  assert.throws(() => provider.configSchema.parse({ claudeCode: { transientPatterns: ['x'.repeat(201)] } }));
  assert.throws(() => provider.configSchema.parse({ claudeCode: { allowedTools: { 'no-such-profile': ['Read'] } } }));
  const parsed = provider.configSchema.parse({ claudeCode: { allowedTools: { 'edit-build': ['Read', 'Bash(npm test)'] }, authPatterns: ['please sign in'], transientPatterns: ['try later'] } });
  assert.deepEqual(parsed.claudeCode.allowedTools, { 'edit-build': ['Read', 'Bash(npm test)'] });
  assert.deepEqual(parsed.claudeCode.authPatterns, ['please sign in']);
});

test('TC-1315 the new keys have no value until the config sets them', () => {
  const parsed = provider.configSchema.parse({});
  assert.equal(parsed.claudeCode.allowedTools, undefined);
  assert.equal(parsed.claudeCode.authPatterns, undefined);
  assert.equal(parsed.claudeCode.transientPatterns, undefined);
});

test('TC-1315 a replaced tool list of a read-only run keeps the path rule for result.json', () => {
  const args = buildArgs({ ...setupInput(), toolProfile: 'read-only' }, { allowedTools: { 'read-only': ['Read'] } });
  assert.equal(args[args.indexOf('--allowedTools') + 1], 'Read,Edit(//work/run/result.json)');
  const edit = buildArgs({ ...setupInput(), toolProfile: 'edit-build' }, { allowedTools: { 'edit-build': ['Read'] } });
  assert.equal(edit[edit.indexOf('--allowedTools') + 1], 'Read');
});

function setupInput(): Parameters<typeof buildArgs>[0] {
  return { runDir: '/work/run', cwd: '/work/checkout', toolProfile: 'read-only' } as Parameters<typeof buildArgs>[0];
}

test('TC-1315 an extra login pattern makes a failed run a permanent error and an extra transient pattern makes it transient', () => {
  const plain = decideOutcome(errorRun('Please sign in again', 1));
  assert.ok('outcome' in plain && plain.outcome.status === 'crashed');
  const auth = decideOutcome(errorRun('Please sign in again', 1), { authPatterns: [/please sign in/i], transientPatterns: [] });
  assert.ok('error' in auth && auth.error.kind === 'permanent');
  const busy = decideOutcome(errorRun('The service is busy, try later', 1), { authPatterns: [], transientPatterns: [/try later/i] });
  assert.ok('error' in busy && busy.error.kind === 'transient');
  const stderrAuth = decideOutcome({ summary: parseStream([]), exitCode: 1, timedOut: false, aborted: false, expectedSkills: [], lastErrorLine: 'Please sign in again' }, { authPatterns: [/please sign in/i], transientPatterns: [] });
  assert.ok('error' in stderrAuth && stderrAuth.error.kind === 'permanent');
  const stderrBusy = decideOutcome({ summary: parseStream([]), exitCode: 1, timedOut: false, aborted: false, expectedSkills: [], lastErrorLine: 'The service is busy, try later' }, { authPatterns: [], transientPatterns: [/try later/i] });
  assert.ok('error' in stderrBusy && stderrBusy.error.kind === 'transient');
});

test('TC-1315 the module passes the config keys to the run: tools, patterns and extra arguments', async (t) => {
  const setup = await setupRun(t, { mode: 'local' });
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo });
  const config = provider.configSchema.parse({
    claudeCode: { command: setup.fake.command, allowedTools: { 'edit-build': ['Read', 'Bash(npm test)'] }, extraArgs: ['--extra'] },
  });
  const instance = await provider.create(config, setup.ctx);
  const runner = instance.adapters[0]?.adapter as typeof setup.runner;
  await runner.run({ ...setup.input, toolProfile: 'edit-build' }, NEVER);
  const dump = JSON.parse(await readFile(dumpTo, 'utf8')) as { args: string[] };
  assert.equal(dump.args[dump.args.indexOf('--allowedTools') + 1], 'Read,Bash(npm test)');
  assert.equal(dump.args.at(-1), '--extra');
});

test('TC-1315 a login pattern of the config turns a failed run into a permanent error', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'error-during-execution.jsonl', exitCode: 1 } });
  const config = provider.configSchema.parse({ claudeCode: { command: setup.fake.command, authPatterns: ['stub returned 401'] } });
  const instance = await provider.create(config, setup.ctx);
  const runner = instance.adapters[0]?.adapter as typeof setup.runner;
  const error = await expectOrchError(() => runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'permanent');
});
