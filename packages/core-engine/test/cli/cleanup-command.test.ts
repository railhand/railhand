import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import { ensureWorkDir } from '../../src/work/layout.ts';
import { acquireLock } from '../../src/work/lock.ts';
import { buildRecord } from '../builders.ts';
import { ARCHIVED, listFiles, makeStoryFolder } from '../work/story-folder.ts';
import { makeCli } from './helpers.ts';
import type { CliHarness } from './helpers.ts';

const CLEANED = ['logs/run-log.jsonl', 'story-archive.tar.br', 'story.md'];

async function addStory(cli: CliHarness, key: string, state: StoryRecord['state']): Promise<void> {
  await ensureWorkDir(cli.workDir);
  await cli.state.save(buildRecord(state, { key }));
  await makeStoryFolder(cli.paths.storyDir(key));
}

async function setup(t: TestContext): Promise<CliHarness> {
  const cli = await makeCli(t);
  await addStory(cli, 'TASK-0001', 'DONE');
  await addStory(cli, 'TASK-0002', 'BLOCKED');
  return cli;
}

test('TC-857 cleanup cleans all finished stories and prints one line for each', async (t) => {
  const cli = await setup(t);
  const { code, io } = await cli.run(['cleanup']);
  assert.equal(code, 0, io.errors.join('\n'));
  assert.match(io.lines.join('\n'), /TASK-0001: .+ -> .+ \(2 log\(s\) deleted, 7 file\(s\) archived\)/);
  assert.doesNotMatch(io.lines.join('\n'), /TASK-0002/);
  assert.deepEqual(await listFiles(cli.paths.storyDir('TASK-0001')), CLEANED);
  const again = await cli.run(['cleanup']);
  assert.match(again.io.lines.join('\n'), /No finished story has files to clean/);
});

test('TC-857 cleanup of one story, and exit code 2 for an open story, an unknown key and two keys', async (t) => {
  const cli = await setup(t);
  const open = await cli.run(['cleanup', 'TASK-0002']);
  assert.equal(open.code, 2);
  assert.match(open.io.errors.join('\n'), /not DONE or CANCELLED/);
  assert.equal((await cli.run(['cleanup', 'TASK-9999'])).code, 2);
  assert.equal((await cli.run(['cleanup', '../x'])).code, 2);
  const two = await cli.run(['cleanup', 'TASK-0001', 'TASK-0002']);
  assert.equal(two.code, 2);
  assert.match(two.io.errors.join('\n'), /Usage: railhand cleanup \[<key>\]/);
  assert.equal((await cli.run(['cleanup', '--dry-run'])).code, 2);
  assert.equal((await cli.run(['cleanup', 'TASK-0001'])).code, 0);
  assert.deepEqual(await listFiles(cli.paths.storyDir('TASK-0001')), CLEANED);
});

test('TC-857 while a process holds the lock the cleanup is saved as a request', async (t) => {
  const cli = await setup(t);
  const lock = await acquireLock(cli.workDir, process.pid, cli.clock);
  assert.ok('release' in lock);
  const before = await listFiles(cli.paths.storyDir('TASK-0001'));
  const { code, io } = await cli.run(['cleanup', 'TASK-0001']);
  assert.equal(code, 0);
  assert.match(io.lines.join('\n'), /Request saved/);
  assert.deepEqual(await listFiles(cli.paths.storyDir('TASK-0001')), before);
  const [name = ''] = (await readdir(cli.paths.requestsDir)).filter((entry) => entry.endsWith('.json'));
  const request = JSON.parse(await readFile(join(cli.paths.requestsDir, name), 'utf8')) as { command: string; args: string[] };
  assert.deepEqual([request.command, request.args], ['cleanup', ['TASK-0001']]);
  await lock.release();
});

test('TC-855 run-once cleans at the end of its pass, and a dry run changes nothing', async (t) => {
  const cli = await setup(t);
  const before = await listFiles(cli.paths.storyDir('TASK-0001'));
  assert.equal((await cli.run(['run-once', '--dry-run'])).code, 0);
  assert.equal((await cli.run(['run-once', '--list-due'])).code, 0);
  assert.equal((await cli.run(['run-once', '--issue', 'TASK-0002'])).code, 0);
  assert.deepEqual(await listFiles(cli.paths.storyDir('TASK-0001')), before);
  assert.equal((await cli.run(['run-once'])).code, 0);
  assert.deepEqual(await listFiles(cli.paths.storyDir('TASK-0001')), CLEANED);
});

test('TC-858 cleanup unpack writes the files of a story, and refuses a second time and a wrong key', async (t) => {
  const cli = await setup(t);
  assert.equal((await cli.run(['cleanup', 'TASK-0001'])).code, 0);
  const target = cli.paths.unpackedStory('TASK-0001');
  const { code, io } = await cli.run(['cleanup', 'unpack', 'TASK-0001']);
  assert.equal(code, 0, io.errors.join('\n'));
  assert.match(io.lines.join('\n'), /Wrote 7 file\(s\) to /);
  assert.deepEqual(await listFiles(target), Object.keys(ARCHIVED).sort());
  assert.equal((await cli.run(['cleanup', 'unpack', 'TASK-0001'])).code, 2);
  assert.equal((await cli.run(['cleanup', 'unpack', 'TASK-0002'])).code, 2);
  assert.equal((await cli.run(['cleanup', 'unpack', '../x'])).code, 2);
  assert.equal((await cli.run(['cleanup', 'unpack'])).code, 2);
});
