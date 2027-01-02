import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit, tempDir } from '@railhand/core-testkit';
import { GitGuard } from '../../src/runs/git-guard.ts';
import { workPaths } from '../../src/work/layout.ts';
import { makeRunner, VALID_AGENT_RESULT } from './helpers.ts';
import type { Behavior } from './helpers.ts';

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);
const records = async (dir: string): Promise<string[]> => readdir(dir).catch(() => []);
const hook = (checkout: string): string => join(checkout, '.git', 'hooks', 'pre-commit');
const config = (checkout: string): Promise<string> => readFile(join(checkout, '.git', 'config'), 'utf8');

async function gitCheckout(checkout: string): Promise<void> {
  await mkdir(checkout, { recursive: true });
  await runGit(['init', '-b', 'main', checkout]);
  await writeFile(join(checkout, 'a.txt'), 'one\n');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'first'], { cwd: checkout });
}

/** What an agent or a test of the repository can write. */
async function changeSettings(checkout: string): Promise<void> {
  await appendFile(join(checkout, '.git', 'config'), '[http]\n\tproxy = http://127.0.0.1:9\n');
  await writeFile(hook(checkout), '#!/bin/sh\n');
}

interface Setup {
  checkout: string;
  dir: string;
  warnings: string[];
  guard(): GitGuard;
}

async function setup(t: TestContext): Promise<Setup> {
  const root = await tempDir(t);
  const checkout = join(root, 'checkout');
  await gitCheckout(checkout);
  const dir = join(root, 'work', 'git-state');
  const warnings: string[] = [];
  // Each call is a new process: it does not know the records of the other ones.
  return { checkout, dir, warnings, guard: () => new GitGuard(dir, { warn: (message) => void warnings.push(message) }) };
}

test('TC-662 the saved git state survives a crash, and the next start puts the settings back', async (t) => {
  const s = await setup(t);
  const before = await config(s.checkout);
  await s.guard().open(s.checkout);
  assert.equal((await records(s.dir)).length, 1, 'the state is on disk outside the checkout');
  await changeSettings(s.checkout);

  await s.guard().recover();

  assert.equal(await config(s.checkout), before);
  assert.equal(await exists(hook(s.checkout)), false);
  assert.deepEqual(await records(s.dir), []);
  assert.equal(s.warnings.length, 1);
});

test('TC-663 the next run in a checkout restores the saved state first, so a changed setting is never the new base', async (t) => {
  const s = await setup(t);
  const before = await config(s.checkout);
  await s.guard().open(s.checkout);
  await changeSettings(s.checkout);

  const next = await s.guard().open(s.checkout);

  assert.equal(await config(s.checkout), before);
  assert.deepEqual(await next?.check(), []);
  assert.deepEqual(await records(s.dir), []);
});

test('TC-664 a change that cannot be undone keeps the record and blocks the checkout', async (t) => {
  const s = await setup(t);
  // A watched file that is too big to save cannot be restored.
  await writeFile(join(s.checkout, '.git', 'info', 'big'), 'x'.repeat(300 * 1024));
  await s.guard().open(s.checkout);
  await writeFile(join(s.checkout, '.git', 'info', 'big'), 'y');
  await s.guard().recover();
  assert.equal((await records(s.dir)).length, 1, 'the record stays');
  const [record = ''] = await records(s.dir);
  await assert.rejects(s.guard().open(s.checkout), (error: Error) => error.message.includes(join(s.dir, record)) && /not safe|could not be restored/.test(error.message));
  await rm(s.checkout, { recursive: true, force: true });
  await s.guard().recover();
  assert.deepEqual(await records(s.dir), [], 'the record of a removed checkout is dropped');
});

test('TC-664 a running record of the same process is not touched, and an unreadable record blocks its checkout', async (t) => {
  const s = await setup(t);
  const guard = s.guard();
  const running = await guard.open(s.checkout);
  await changeSettings(s.checkout);
  await guard.recover();
  assert.equal(await exists(hook(s.checkout)), true, 'the run is still active');
  assert.equal((await running?.check())?.length, 2);

  await s.guard().open(s.checkout);
  const [record = ''] = await records(s.dir);
  await writeFile(join(s.dir, record), '{"schemaVersion":1}');
  await assert.rejects(s.guard().open(s.checkout), /cannot be read/);
  await s.guard().recover();
  assert.deepEqual(await records(s.dir), [record]);
});

test('TC-664 a record that names a path outside the git folder is refused', async (t) => {
  const s = await setup(t);
  await s.guard().open(s.checkout);
  const [record = ''] = await records(s.dir);
  const saved = JSON.parse(await readFile(join(s.dir, record), 'utf8')) as { entries: unknown[] };
  saved.entries = [['../../outside', { signature: 'x', kind: 'file', mode: 420, content: 'eA==' }]];
  await writeFile(join(s.dir, record), JSON.stringify(saved));
  await assert.rejects(s.guard().open(s.checkout), /cannot be read/);
  assert.equal(await exists(join(s.checkout, '..', 'outside')), false);
});

test('TC-666 an agent run has its git state on disk while it runs, and no record stays after it', async (t) => {
  const seen: number[] = [];
  const workDirs: string[] = [];
  const behavior: Behavior = async (input) => {
    seen.push((await records(workPaths(workDirs[0] ?? '').gitStateDir)).length);
    await writeFile(join(input.runDir, 'result.json'), VALID_AGENT_RESULT);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  workDirs.push(kit.workDir);
  await gitCheckout(kit.checkout);
  const result = await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' }, checkout: kit.checkout }));
  assert.ok(result.ok);
  assert.deepEqual(seen, [1]);
  assert.deepEqual(await records(workPaths(kit.workDir).gitStateDir), []);
});

test('TC-666 a read-only run that cannot start leaves no record', async (t) => {
  const kit = await makeRunner(t);
  await gitCheckout(kit.checkout);
  await writeFile(join(kit.checkout, 'a.txt'), 'changed\n');
  await assert.rejects(kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' }, checkout: kit.checkout })), /uncommitted changes/);
  assert.deepEqual(await records(workPaths(kit.workDir).gitStateDir), []);
});
