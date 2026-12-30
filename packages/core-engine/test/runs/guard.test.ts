import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, rename, stat, symlink, writeFile } from 'node:fs/promises';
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

/** A folder next to the run directory with one file that the guard must never touch. */
async function outsideFolder(runDir: string): Promise<string> {
  const outside = join(runDir, '..', 'outside');
  await mkdir(join(outside, 'sub'), { recursive: true });
  await writeFile(join(outside, 'sub', 'keep.txt'), 'keep');
  return outside;
}

test('TC-621 a link in the run directory is never followed, so no file outside is deleted', async (t) => {
  const { runDir } = await makeCheckout(t);
  const snapshot = await snapshotRun(runDir, undefined);
  const outside = await outsideFolder(runDir);
  // A junction needs no rights on Windows. Other systems ignore the type.
  await symlink(outside, join(runDir, 'a.log'), 'junction');
  await symlink(runDir, join(runDir, 'loop'), 'junction');
  const report = await checkReadOnly(snapshot, runDir, undefined);
  assert.deepEqual(report.violations, ['New file in the run directory: loop']);
  assert.equal(await readFile(join(outside, 'sub', 'keep.txt'), 'utf8'), 'keep');
  assert.equal(await exists(join(runDir, 'loop')), false);
});

test('TC-621 a run directory that was replaced by a link deletes nothing', async (t) => {
  const { runDir } = await makeCheckout(t);
  const snapshot = await snapshotRun(runDir, undefined);
  const outside = await outsideFolder(runDir);
  await rename(runDir, `${runDir}-moved`);
  await symlink(outside, runDir, 'junction');
  const report = await checkReadOnly(snapshot, runDir, undefined);
  assert.deepEqual(report.violations, ['The run directory cannot be read, so it was not checked: .']);
  assert.equal(await readFile(join(outside, 'sub', 'keep.txt'), 'utf8'), 'keep');
});

// File modes stop neither Windows nor root from reading a folder.
test('TC-621 a folder of the run directory that cannot be read is a violation', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const { runDir } = await makeCheckout(t);
  const snapshot = await snapshotRun(runDir, undefined);
  await mkdir(join(runDir, 'closed'));
  await writeFile(join(runDir, 'closed', 'evil.sh'), 'x');
  await chmod(join(runDir, 'closed'), 0o000);
  // The mode is set back here, because the temp folder is removed before any later `t.after` hook.
  try {
    const report = await checkReadOnly(snapshot, runDir, undefined);
    assert.equal(report.ok, false);
    assert.ok(report.violations.includes('The run directory cannot be read, so it was not checked: closed'), report.violations.join(', '));
    assert.ok(report.violations.some((line) => line.startsWith('New file in the run directory: closed')));
  } finally {
    await chmod(join(runDir, 'closed'), 0o755).catch(() => undefined);
  }
});

test('TC-621 a nested repository that a run makes is removed, so the next read-only run can start', async (t) => {
  const { checkout, runDir } = await makeCheckout(t);
  const snapshot = await snapshotRun(runDir, checkout);
  await runGit(['init', '-b', 'main', join(checkout, 'vendor')]);
  await writeFile(join(checkout, 'vendor', 'x.txt'), 'x');
  const report = await checkReadOnly(snapshot, runDir, checkout);
  assert.equal(report.ok, false);
  assert.equal(await exists(join(checkout, 'vendor')), false);
  await snapshotRun(runDir, checkout);
});
