import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit, tempDir } from '@railhand/core-testkit';
import { checkReadOnly, DEFAULT_ALLOWED_NEW_FILES, snapshotRun } from '../../src/runs/guard.ts';

async function makeCheckout(t: Parameters<typeof tempDir>[0]): Promise<{ checkout: string; runDir: string }> {
  const root = await tempDir(t);
  const checkout = join(root, 'checkout');
  const runDir = join(root, 'run');
  await mkdir(join(checkout, 'src'), { recursive: true });
  await mkdir(runDir, { recursive: true });
  await runGit(['init', '-b', 'main', checkout]);
  await writeFile(join(checkout, 'src', 'A.kt'), 'class A\n');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'first'], { cwd: checkout });
  await writeFile(join(runDir, 'prompt.md'), 'prompt');
  return { checkout, runDir };
}

const git = (checkout: string, ...args: string[]): Promise<string> => runGit(args, { cwd: checkout });
const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

test('TC-621 a clean read-only run passes, result.json and logs are allowed', async (t) => {
  const { checkout, runDir } = await makeCheckout(t);
  const snapshot = await snapshotRun(runDir, checkout);
  await writeFile(join(runDir, 'result.json'), '{}');
  await writeFile(join(runDir, 'agent.log'), 'log');
  await writeFile(join(runDir, 'claude-settings.json'), '{}');
  const report = await checkReadOnly(snapshot, runDir, checkout);
  assert.deepEqual(report, { ok: true, violations: [] });
  assert.equal(await readFile(join(runDir, 'result.json'), 'utf8'), '{}');
});

test('TC-621 an edited file is restored, a new file is removed, and a new file in the run directory is deleted', async (t) => {
  const { checkout, runDir } = await makeCheckout(t);
  const snapshot = await snapshotRun(runDir, checkout);
  await writeFile(join(checkout, 'src', 'A.kt'), 'class Hacked\n');
  await writeFile(join(checkout, 'src', 'New.kt'), 'class New\n');
  await writeFile(join(runDir, 'notes.txt'), 'notes');
  await writeFile(join(runDir, 'result.json'), '{}');
  const report = await checkReadOnly(snapshot, runDir, checkout);
  assert.equal(report.ok, false);
  assert.ok(report.violations.some((line) => line.includes('src/A.kt')));
  assert.ok(report.violations.some((line) => line.includes('src/New.kt')));
  assert.ok(report.violations.some((line) => line.includes('notes.txt')));
  assert.equal(await readFile(join(checkout, 'src', 'A.kt'), 'utf8'), 'class A\n');
  assert.equal(await exists(join(checkout, 'src', 'New.kt')), false);
  assert.equal(await exists(join(runDir, 'notes.txt')), false);
  assert.equal((await git(checkout, 'status', '--porcelain')).trim(), '');
  assert.equal(await exists(join(runDir, 'result.json')), true);
});

test('TC-621 a staged change, a new commit and a new branch are undone', async (t) => {
  const { checkout, runDir } = await makeCheckout(t);
  const before = (await git(checkout, 'rev-parse', 'HEAD')).trim();
  const snapshot = await snapshotRun(runDir, checkout);
  await git(checkout, 'checkout', '-b', 'other');
  await writeFile(join(checkout, 'src', 'B.kt'), 'class B\n');
  await git(checkout, 'add', '.');
  await runGit(['-c', 'user.name=T', '-c', 'user.email=t@yourcompany.example', 'commit', '-m', 'agent commit'], { cwd: checkout });
  await writeFile(join(checkout, 'src', 'A.kt'), 'class Staged\n');
  await git(checkout, 'add', '.');
  const report = await checkReadOnly(snapshot, runDir, checkout);
  assert.equal(report.ok, false);
  assert.ok(report.violations.some((line) => /commit|branch|HEAD/i.test(line)));
  assert.equal((await git(checkout, 'rev-parse', 'HEAD')).trim(), before);
  assert.equal((await git(checkout, 'branch', '--show-current')).trim(), 'main');
  assert.equal((await git(checkout, 'status', '--porcelain')).trim(), '');
  assert.equal(await readFile(join(checkout, 'src', 'A.kt'), 'utf8'), 'class A\n');
});

test('TC-621 a new folder with files in the run directory is removed', async (t) => {
  const { checkout, runDir } = await makeCheckout(t);
  const snapshot = await snapshotRun(runDir, checkout);
  await mkdir(join(runDir, 'scratch', 'deep'), { recursive: true });
  await writeFile(join(runDir, 'scratch', 'deep', 'x.txt'), 'x');
  const report = await checkReadOnly(snapshot, runDir, checkout);
  assert.equal(report.ok, false);
  assert.equal(await exists(join(runDir, 'scratch')), false);
  assert.equal(await exists(join(runDir, 'prompt.md')), true);
});

test('TC-621 a run without a checkout only checks the run directory', async (t) => {
  const { runDir } = await makeCheckout(t);
  const snapshot = await snapshotRun(runDir, undefined);
  await writeFile(join(runDir, 'extra.md'), 'x');
  assert.deepEqual((await checkReadOnly(snapshot, runDir, undefined)).violations, ['New file in the run directory: extra.md']);
});

test('TC-621 a checkout that has changes before the run is refused, nothing is touched', async (t) => {
  const { checkout, runDir } = await makeCheckout(t);
  await writeFile(join(checkout, 'src', 'A.kt'), 'class Work in progress\n');
  await assert.rejects(snapshotRun(runDir, checkout), (error: Error & { kind?: string }) => error.kind === 'permanent' && /uncommitted/i.test(error.message));
  assert.equal(await readFile(join(checkout, 'src', 'A.kt'), 'utf8'), 'class Work in progress\n');
});

test('TC-621 the allowed names can be changed by the caller', async (t) => {
  const { runDir } = await makeCheckout(t);
  const snapshot = await snapshotRun(runDir, undefined);
  await writeFile(join(runDir, 'transcript.txt'), 'x');
  const report = await checkReadOnly(snapshot, runDir, undefined, { allowedNewFile: (name) => name === 'transcript.txt' || DEFAULT_ALLOWED_NEW_FILES.test(name) });
  assert.equal(report.ok, true);
});
