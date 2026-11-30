import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, stat } from 'node:fs/promises';
import type { StoryRecord } from '@railhand/core-api';
import { buildStartRequest, tempDir } from '@railhand/core-testkit';
import { question, readyRecord, review } from '../builders.ts';
import { makeCli } from './helpers.ts';
import type { CliHarness } from './helpers.ts';

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

async function addStory(cli: CliHarness, record: StoryRecord): Promise<void> {
  await cli.tracker.acceptStart(buildStartRequest({ key: record.key, owner: record.owner }));
  await cli.state.save(record);
}

function freshFolders(names: string[]): string[] {
  return names.filter((name) => name.startsWith('railhand-'));
}

test('TC-827 in github-actions mode with --fresh-work-dir run-once writes ::notice:: lines and deletes the temp folder at the end', async (t) => {
  const cli = await makeCli(t);
  const tmp = await tempDir(t);
  await addStory(cli, readyRecord('ANALYZING', { key: 'TASK-0002' }));
  cli.knowledge.queuePrepare({ status: 'ready', versions: {} });
  cli.units.queue('analyze-requirements', review({ questions: [question('Q1')] }));
  const written: string[] = [];
  const seen: string[][] = [];
  const poll = cli.tracker.findStarts.bind(cli.tracker);
  cli.tracker.findStarts = async () => {
    seen.push(freshFolders(await readdir(tmp)));
    return poll();
  };
  const { code } = await cli.run(['--mode', 'github-actions', 'run-once', '--fresh-work-dir', '--issue', 'TASK-0002'], { tmpDir: tmp, stdout: { write: (text) => written.push(text) } });
  assert.equal(code, 0);
  assert.equal((await cli.state.load('TASK-0002'))?.state, 'NEEDS_REFINEMENT');
  assert.ok(written.some((text) => text.startsWith('::notice title=TASK-0002::')), written.join('|'));
  assert.equal(seen[0]?.length, 1, 'the fresh folder exists while the run polls');
  assert.deepEqual(freshFolders(await readdir(tmp)), []);
  assert.equal(await exists(cli.workDir), false, 'the configured workDir is not used');
});

test('TC-827 the temp folder is new, is not the configured workDir, and is deleted after a failed run', async (t) => {
  const cli = await makeCli(t);
  const tmp = await tempDir(t);
  await mkdir(cli.workDir, { recursive: true });
  const before = await readdir(cli.workDir);
  let folderContent: string[] | undefined;
  cli.tracker.findStarts = async () => {
    const [name] = freshFolders(await readdir(tmp));
    folderContent = name === undefined ? undefined : await readdir(`${tmp}/${name}/stories`).catch(() => []);
    throw new Error('the tracker is down');
  };
  const { code, io } = await cli.run(['run-once', '--fresh-work-dir'], { tmpDir: tmp });
  assert.equal(code, 1);
  assert.match(io.errors.join('\n'), /the tracker is down/);
  assert.ok(folderContent !== undefined, 'the new folder exists during the run');
  assert.deepEqual(folderContent, [], 'no old story in the new folder');
  assert.deepEqual(freshFolders(await readdir(tmp)), []);
  assert.deepEqual(await readdir(cli.workDir), before, 'the configured workDir is not changed');
});

test('TC-827 a config error with --fresh-work-dir makes no folder', async (t) => {
  const cli = await makeCli(t);
  const tmp = await tempDir(t);
  const { code } = await cli.run(['--mode', 'nowhere', 'run-once', '--fresh-work-dir'], { tmpDir: tmp });
  assert.equal(code, 2);
  assert.deepEqual(await readdir(tmp), []);
});

test('TC-831 run-once --list-due --json prints one JSON line, takes no lock and writes no state', async (t) => {
  const cli = await makeCli(t);
  await addStory(cli, readyRecord('ANALYZING', { key: 'TASK-0001', priority: 3 }));
  await addStory(cli, readyRecord('ANALYZING', { key: 'TASK-0002', priority: 1 }));
  const accepted = cli.tracker.calls.of('acceptStart').length;
  const { code, io } = await cli.run(['run-once', '--list-due', '--json']);
  assert.equal(code, 0);
  assert.deepEqual(io.lines, ['["TASK-0002","TASK-0001"]']);
  assert.equal(await exists(cli.paths.lockFile), false);
  assert.equal(cli.units.calls.of('run').length, 0);
  assert.equal(cli.tracker.calls.of('acceptStart').length, accepted);
  assert.equal((await cli.state.load('TASK-0001'))?.state, 'ANALYZING');
  assert.deepEqual(io.errors, []);
});

test('TC-831 --list-due works while a live process holds the lock, and --json alone is a usage error', async (t) => {
  const cli = await makeCli(t);
  await addStory(cli, readyRecord('ANALYZING', { key: 'TASK-0001' }));
  const listed = await cli.run(['run-once', '--list-due', '--json'], { isAlive: () => true });
  assert.deepEqual(listed.io.lines, ['["TASK-0001"]']);
  const alone = await cli.run(['run-once', '--json']);
  assert.equal(alone.code, 2);
  assert.match(alone.io.errors.join('\n'), /--list-due/);
});

test('TC-831 --list-due with --fresh-work-dir leaves no folder', async (t) => {
  const cli = await makeCli(t);
  const tmp = await tempDir(t);
  const { code, io } = await cli.run(['run-once', '--list-due', '--json', '--fresh-work-dir'], { tmpDir: tmp });
  assert.equal(code, 0);
  assert.deepEqual(io.lines, ['[]']);
  assert.deepEqual(freshFolders(await readdir(tmp)), []);
});
