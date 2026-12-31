import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildStartRequest } from '@railhand/core-testkit';
import { ensureWorkDir } from '../../src/work/layout.ts';
import { writeRequest } from '../../src/work/requests.ts';
import { readyRecord } from '../builders.ts';
import { makeCli } from './helpers.ts';
import type { CliHarness } from './helpers.ts';

/** The command and the arguments of each request file of a folder, in name order. */
async function requestsIn(dir: string): Promise<string[]> {
  const names = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort();
  const texts = await Promise.all(names.map((name) => readFile(join(dir, name), 'utf8')));
  return texts.map((text) => {
    const value = JSON.parse(text) as { request?: { command: string; args: string[] }; command: string; args: string[] };
    const request = value.request ?? value;
    return [request.command, ...request.args].join(' ');
  });
}

async function queue(cli: CliHarness, commands: readonly (readonly string[])[]): Promise<void> {
  for (const [command = '', ...args] of commands) {
    await writeRequest(cli.workDir, { schemaVersion: 1, command, args, user: 'jdoe', time: cli.clock.now().toISOString() });
    cli.clock.advance(1000);
  }
}

test('TC-880 a pass that is limited to one story leaves a request of another story for a later tick', async (t) => {
  const cli = await makeCli(t);
  await ensureWorkDir(cli.workDir);
  for (const key of ['TASK-0001', 'TASK-0002', 'TASK-0003']) await cli.tracker.acceptStart(buildStartRequest({ key, owner: 'jdoe' }));
  for (const key of ['TASK-0001', 'TASK-0002']) await cli.state.save(readyRecord('BLOCKED', { key }));
  await queue(cli, [['cancel', 'TASK-0002'], ['start', 'TASK-0003'], ['cleanup', 'TASK-0002'], ['resume', 'TASK-0001']]);

  const limited = await cli.run(['run-once', '--issue', 'TASK-0001']);
  assert.equal(limited.code, 0, limited.io.errors.join('\n'));
  assert.deepEqual(await requestsIn(cli.paths.requestsDir), ['cancel TASK-0002', 'start TASK-0003', 'cleanup TASK-0002']);
  assert.deepEqual(await requestsIn(cli.paths.requestsDoneDir), ['resume TASK-0001']);
  assert.equal((await cli.state.load('TASK-0002'))?.state, 'BLOCKED');

  const full = await cli.run(['run-once']);
  assert.equal(full.code, 0, full.io.errors.join('\n'));
  assert.deepEqual(await requestsIn(cli.paths.requestsDir), []);
  assert.equal((await cli.state.load('TASK-0002'))?.state, 'CANCELLED');
  assert.notEqual(await cli.state.load('TASK-0003'), undefined);
});
