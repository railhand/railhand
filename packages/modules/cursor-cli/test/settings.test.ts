import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expectOrchError } from '@railhand/core-testkit';
import provider, { decideOutcome, parseStream, type Finished } from '../src/index.ts';
import { NEVER, setupRun } from './helpers/setup.ts';

// Settings of the config block that follow changes of the CLI without a code change (AC-1308.1, AC-1308.2).

function failedRun(lastErrorLine: string): Finished {
  return { summary: parseStream([]), exitCode: 1, timedOut: false, aborted: false, lastErrorLine };
}

test('TC-1315 the block refuses a pattern that is not a regular expression and keeps its old shape without the new keys', () => {
  assert.throws(() => provider.configSchema.parse({ cursorCli: { authPatterns: ['('] } }), /regular expression/);
  assert.throws(() => provider.configSchema.parse({ cursorCli: { transientPatterns: ['x'.repeat(201)] } }));
  assert.deepEqual(provider.configSchema.parse({}), { cursorCli: { command: 'agent' } });
  const parsed = provider.configSchema.parse({ cursorCli: { extraArgs: ['--trust'], authPatterns: ['sign in'], transientPatterns: ['try later'] } });
  assert.deepEqual(parsed.cursorCli.extraArgs, ['--trust']);
});

test('TC-1315 an extra login pattern and an extra transient pattern change the kind of the error', () => {
  const plain = decideOutcome(failedRun('Please sign in again'));
  assert.ok('outcome' in plain && plain.outcome.status === 'crashed');
  const auth = decideOutcome(failedRun('Please sign in again'), { authPatterns: [/sign in/i], transientPatterns: [] });
  assert.ok('error' in auth && auth.error.kind === 'permanent');
  const busy = decideOutcome(failedRun('The service is busy, come back later'), { authPatterns: [], transientPatterns: [/come back later/i] });
  assert.ok('error' in busy && busy.error.kind === 'transient');
});

test('TC-1315 the module passes extra arguments and patterns of the config to the run', async (t) => {
  const setup = await setupRun(t);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo });
  const config = provider.configSchema.parse({ cursorCli: { command: setup.fake.command, extraArgs: ['--extra'] } });
  const runner = (await provider.create(config, setup.ctx)).adapters[0]?.adapter as typeof setup.runner;
  await runner.run(setup.input, NEVER);
  const dump = JSON.parse(await readFile(dumpTo, 'utf8')) as { args: string[] };
  assert.equal(dump.args.at(-1), '--extra');
});

test('TC-1315 a login pattern of the config turns a failed run into a permanent error', async (t) => {
  const setup = await setupRun(t);
  await setup.fake.configure({ exitCode: 1, stderr: 'Please sign in again' });
  const config = provider.configSchema.parse({ cursorCli: { command: setup.fake.command, authPatterns: ['sign in'] } });
  const runner = (await provider.create(config, setup.ctx)).adapters[0]?.adapter as typeof setup.runner;
  assert.equal((await expectOrchError(() => runner.run(setup.input, NEVER))).kind, 'permanent');
});
