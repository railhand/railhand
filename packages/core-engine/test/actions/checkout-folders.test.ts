import assert from 'node:assert/strict';
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { buildSubTaskInput, runGit, tempDir } from '@railhand/core-testkit';
import { buildPartRecord } from '../builders.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';

const KEYS = ['TASK-0001', 'TASK-0002'] as const;

/** A harness with one story for each key. Each story has one part in `CODING` and the same target repository. */
async function twoStories(t: TestContext, options: { checkoutsDir?: string; announceCheckouts?: boolean } = {}): Promise<Harness> {
  const h = await makeHarness(t, { codeHost: true, ...options });
  for (const key of KEYS) {
    await h.start(featureStart({ key, ref: `inbox/${key}.md` }));
    const record = await h.record(key);
    const subTaskKey = `${key}-01`;
    record.state = 'IMPLEMENTING';
    record.parts = [buildPartRecord({ number: 1, title: '[AI] 01 Add endpoint', slug: 'add-endpoint', subTaskKey, state: 'CODING' })];
    await h.state.save(record);
    await mkdir(h.paths.subTaskDir(key, subTaskKey), { recursive: true });
    await h.tracker.upsertSubTask(key, buildSubTaskInput(1));
  }
  h.tracker.calls.calls.length = 0;
  return h;
}

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

async function checkoutMessages(h: Harness, key: string): Promise<string[]> {
  return (await h.tracker.readIssue(key)).comments.map((comment) => comment.body).filter((body) => body.includes(':checkout -->'));
}

test('TC-836 two stories that change one repository get two checkout folders in the first root', async (t) => {
  const root = await tempDir(t);
  const checkoutsDir = join(root, 'railhand-checkouts');
  const h = await twoStories(t, { checkoutsDir });
  await Promise.all(KEYS.map((key) => h.executor.execute([{ kind: 'create-checkout', storyKey: key, part: 1, from: 'default' }])));
  for (const key of KEYS) {
    const dir = join(checkoutsDir, `${key}-01`);
    assert.equal((await runGit(['branch', '--show-current'], { cwd: dir })).trim(), `ai/${key.toLowerCase()}-01-add-endpoint`);
    assert.match((await runGit(['remote', 'get-url', 'origin'], { cwd: dir })).trim(), /sample/);
    assert.equal((await runGit(['rev-parse', '--is-shallow-repository'], { cwd: dir })).trim(), 'false');
  }
  assert.equal(await exists(join(h.workDir, 'checkouts', 'TASK-0001-01')), false);
  await h.executor.execute([{ kind: 'remove-checkout', storyKey: 'TASK-0001', part: 1 }]);
  assert.equal(await exists(join(checkoutsDir, 'TASK-0001-01')), false);
  assert.equal(await exists(join(checkoutsDir, 'TASK-0002-01')), true);
});

test('TC-836 without a given folder the checkouts stay in <workDir>/checkouts', async (t) => {
  const h = await twoStories(t);
  await h.executor.execute([{ kind: 'create-checkout', storyKey: 'TASK-0001', part: 1, from: 'default' }]);
  assert.equal(await exists(join(h.workDir, 'checkouts', 'TASK-0001-01', '.git')), true);
});

test('TC-837 the tracker gets one message with the folder of a checkout outside workDir', async (t) => {
  const root = await tempDir(t);
  const checkoutsDir = join(root, 'railhand-checkouts');
  const h = await twoStories(t, { checkoutsDir });
  const create = { kind: 'create-checkout' as const, storyKey: 'TASK-0001', part: 1, from: 'default' as const };
  await h.executor.execute([create]);
  await h.executor.execute([create]);
  const messages = await checkoutMessages(h, 'TASK-0001');
  assert.equal(messages.length, 1);
  const [message = ''] = messages;
  assert.ok(message.includes('TASK-0001-01'));
  assert.ok(message.includes(join(checkoutsDir, 'TASK-0001-01')));
  assert.ok(message.includes('github:yourcompany/sample'));
  assert.ok(message.includes('ai/task-0001-01-add-endpoint'));
  assert.ok(message.includes('railhand:TASK-0001-01:checkout'));
  assert.deepEqual(await checkoutMessages(h, 'TASK-0002'), []);
});

test('TC-837 a repeat of create-checkout makes no second call to the tracker', async (t) => {
  const h = await twoStories(t, { checkoutsDir: join(await tempDir(t), 'railhand-checkouts') });
  const create = { kind: 'create-checkout' as const, storyKey: 'TASK-0001', part: 1, from: 'default' as const };
  await h.executor.execute([create]);
  await h.executor.execute([create]);
  assert.equal(h.tracker.calls.of('postMessage').length, 1);
});

test('TC-837 a tracker that is down does not fail the checkout, and the message is tried again', async (t) => {
  const checkoutsDir = join(await tempDir(t), 'railhand-checkouts');
  const h = await twoStories(t, { checkoutsDir });
  const post = h.tracker.postMessage.bind(h.tracker);
  h.tracker.postMessage = () => Promise.reject(new Error('tracker is down'));
  const create = { kind: 'create-checkout' as const, storyKey: 'TASK-0001', part: 1, from: 'default' as const };
  const report = await h.executor.execute([create]);
  assert.deepEqual(report.failedStories, []);
  assert.equal(await exists(join(checkoutsDir, 'TASK-0001-01', '.git')), true);
  assert.deepEqual(await checkoutMessages(h, 'TASK-0001'), []);
  h.tracker.postMessage = post;
  await h.executor.execute([create]);
  assert.equal((await checkoutMessages(h, 'TASK-0001')).length, 1);
});

test('TC-837 a folder without the tracker markdown gets no message, because the path is private to the computer', async (t) => {
  const h = await twoStories(t, { checkoutsDir: join(await tempDir(t), 'railhand-checkouts'), announceCheckouts: false });
  await h.executor.execute([{ kind: 'create-checkout', storyKey: 'TASK-0001', part: 1, from: 'default' }]);
  assert.deepEqual(await checkoutMessages(h, 'TASK-0001'), []);
});

test('TC-837 without a given folder the tracker gets no message', async (t) => {
  const h = await twoStories(t);
  await h.executor.execute([{ kind: 'create-checkout', storyKey: 'TASK-0001', part: 1, from: 'default' }]);
  assert.deepEqual(await checkoutMessages(h, 'TASK-0001'), []);
});
