import assert from 'node:assert/strict';
import { access, chmod, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { tempDir, testModuleContext } from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { createRuntime } from '../src/runtime.ts';
import { at, put, storyText } from './helpers.ts';

/** A folder that does not exist yet, in a temp folder that shows every file that is written. */
async function setup(t: TestContext) {
  const home = await tempDir(t);
  const dataDir = await tempDir(t);
  const dir = join(home, 'railhand');
  const ctx = await testModuleContext({ moduleId: 'markdown', dataDir });
  const config = provider.configSchema.parse({ markdown: { dir, owner: 'jdoe' } });
  return { home, dir, dataDir, ctx, config };
}

const FIRST_FILES = ['ATTENTION.md', 'BOARD.md', 'README.md', 'templates/story.md', 'templates/bug.md', 'templates/review.md', 'inbox', 'stories', 'archive'];

async function assertReady(dir: string): Promise<void> {
  for (const name of FIRST_FILES) await access(join(dir, name));
}

/** True on a system where `chmod` can take the write right away from this user. */
const CAN_LOCK_FOLDERS = process.platform !== 'win32' && process.getuid?.() !== 0;

test('TC-1118 create and check write nothing, and check is ok for a folder that does not exist yet', async (t) => {
  const { home, dataDir, ctx, config } = await setup(t);
  const result = await provider.check(await provider.create(config, ctx));
  assert.equal(result.ok, true);
  assert.match(result.message, /does not exist yet/);
  assert.deepEqual(await readdir(home), []);
  assert.deepEqual(await readdir(dataDir), []);
});

test('TC-1118 the search for starts writes nothing, and the first poll of changes makes the folder ready', async (t) => {
  const { home, dir, ctx, config } = await setup(t);
  const { tracker } = createRuntime(config, ctx);
  assert.deepEqual(await tracker.findStarts(), []);
  assert.deepEqual(await readdir(home), []);
  assert.deepEqual(await tracker.listChanged(undefined), []);
  await assertReady(dir);
});

test('TC-1118 start and review make the folder ready before they write the inbox file', async (t) => {
  for (const write of ['start', 'review'] as const) {
    const { home, dir, ctx, config } = await setup(t);
    const { tracker } = createRuntime(config, ctx);
    const story = await put(home, 'story.md', storyText());
    await (write === 'start' ? tracker.startFromFile(story) : tracker.startReview('https://github.yourcompany.example/o/r/pull/1'));
    await assertReady(dir);
    assert.equal((await readdir(join(dir, 'inbox'))).length, 1, write);
  }
});

test('TC-1118 accepting a file that a person put into a new inbox makes the folder ready', async (t) => {
  const { dir, ctx, config } = await setup(t);
  await put(dir, 'inbox/first.md', storyText());
  const { tracker } = createRuntime(config, ctx);
  const [start] = await tracker.findStarts();
  await tracker.acceptStart(at(start === undefined ? [] : [start]));
  await assertReady(dir);
});

test('TC-1118 a folder that could not be made is made at a later poll', async (t) => {
  const { dir, ctx, config } = await setup(t);
  const { tracker } = createRuntime(config, ctx);
  await writeFile(dir, 'in the way');
  await assert.rejects(tracker.listChanged(undefined));
  await rm(dir);
  await tracker.listChanged(undefined);
  await assertReady(dir);
});

test('TC-1118 create refuses a folder that cannot be made', async (t) => {
  const { home, ctx } = await setup(t);
  const file = await put(home, 'file', 'text');
  for (const dir of [file, join(file, 'below')]) {
    const config = provider.configSchema.parse({ markdown: { dir, owner: 'jdoe' } });
    await assert.rejects(provider.create(config, ctx), { message: /cannot be used: .*file is not a folder/, kind: 'permanent' }, dir);
  }
});

test('TC-1118 a folder without the write right fails in create and in check', { skip: !CAN_LOCK_FOLDERS }, async (t) => {
  const { home, dir, ctx, config } = await setup(t);
  const instance = await provider.create(config, ctx);
  // The rights are given back in the test itself, because the temp folder is removed before a later hook runs.
  const locked = async (folder: string, check: () => Promise<void>): Promise<void> => {
    await chmod(folder, 0o500);
    await check().finally(() => chmod(folder, 0o700));
  };
  await locked(home, async () => {
    await assert.rejects(provider.create(config, ctx), /cannot be made, because .* is not writable/);
    assert.match((await provider.check(instance)).message, /is not writable/);
  });
  await put(dir, 'README.md', 'mine');
  await locked(dir, async () => {
    await assert.rejects(provider.create(config, ctx), /is not readable and writable/);
    assert.equal((await provider.check(instance)).ok, false);
  });
});
