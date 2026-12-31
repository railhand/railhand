import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  describeDocsStoreContract,
  describeIssueTrackerContract,
  describeModuleProviderContract,
  describeNotifierContract,
  describeStateStoreContract,
  tempDir,
  testModuleContext,
} from '@railhand/core-testkit';
import { makeCommands } from '../src/commands.ts';
import provider from '../src/index.ts';
import { makeFixture, put, storyText } from './helpers.ts';

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

describeIssueTrackerContract('TC-1115 markdown IssueTracker', async () => {
  const fixture = await makeFixture(undefined);
  await put(fixture.dir, 'inbox/first.md', storyText());
  return fixture.runtime.tracker;
});
describeStateStoreContract('TC-1115 markdown StateStore', async () => (await makeFixture(undefined)).runtime.state);
describeDocsStoreContract('TC-1115 markdown DocsStore', async () => (await makeFixture(undefined)).runtime.docs);
describeNotifierContract('TC-1115 markdown-attention Notifier', async () => (await makeFixture(undefined)).runtime.notifier);
describeModuleProviderContract('TC-1115 markdown ModuleProvider', () => provider, { packageDir: PACKAGE_DIR, validConfig: {} });

test('TC-1115 create gives the four adapters and the commands, and check does not write', async (t) => {
  const dir = await tempDir(t);
  const ctx = await testModuleContext({ moduleId: 'markdown', dataDir: await tempDir(t) });
  const config = provider.configSchema.parse({ markdown: { dir, owner: 'jdoe' } });
  const instance = await provider.create(config, ctx);
  assert.deepEqual(
    instance.adapters.map((adapter) => `${adapter.port}:${adapter.id}`),
    ['IssueTracker:markdown', 'StateStore:markdown', 'DocsStore:markdown', 'Notifier:markdown-attention'],
  );
  assert.deepEqual(instance.commands?.map((command) => command.name), ['start', 'review']);
  const result = await provider.check(instance);
  assert.equal(result.ok, true);
  assert.match(result.message, /0 stories, 0 inbox files/);
  assert.equal((await provider.check({ adapters: [] })).ok, false);
  assert.deepEqual(provider.configSchema.parse({}), { markdown: { dir: '~/railhand', keyPrefix: 'TASK', pollSeconds: 60, archiveAfterDays: 30 } });
  assert.ok(!provider.configSchema.safeParse({ markdown: { dir, keyPrefix: '1x' } }).success);
  assert.deepEqual(await readdir(dir), []);
});

test('TC-1115 TC-1118 check warns about broken person files before the first poll and counts only stories', async (t) => {
  const dir = await tempDir(t);
  await put(dir, 'inbox/broken.md', storyText({ type: 'epic' }));
  await put(dir, 'stories/TASK-0001/story.md', '---\nstatus: [\n---\n');
  await put(dir, 'stories/.DS_Store', 'x');
  const ctx = await testModuleContext({ moduleId: 'markdown', dataDir: await tempDir(t) });
  const instance = await provider.create(provider.configSchema.parse({ markdown: { dir, owner: 'jdoe' } }), ctx);
  const result = await provider.check(instance);
  assert.equal(result.ok, true);
  assert.match(result.message, /: 1 stories, 1 inbox files$/);
  assert.equal(result.warnings?.length, 2);
  assert.match(result.warnings[0] ?? '', /^inbox\/broken\.md: type: type must be/);
  assert.match(result.warnings[1] ?? '', /^stories\/TASK-0001\/story\.md: The front matter is not valid YAML/);
  // A fixed file has no warning any more.
  await put(dir, 'inbox/broken.md', storyText({ title: 'Now fine' }));
  assert.equal((await provider.check(instance)).warnings?.length, 1);
});

test('TC-1115 the commands start and review write one inbox file and report errors', async (t) => {
  const fixture = await makeFixture(t);
  const commands = makeCommands(fixture.runtime.tracker);
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (text: string) => out.push(text), err: (text: string) => err.push(text) };
  const [start, review] = commands;
  assert.equal(await review?.run(['https://github.com/o/r/pull/5'], io), 0);
  assert.match(out.join(''), /review-o-r-pull-5\.md/);
  assert.equal(await review?.run([], io), 2);
  assert.equal(await start?.run(['/no/such/file.md'], io), 2);
  assert.match(err.join(''), /Usage: railhand markdown review[\s\S]*does not exist/);
});
