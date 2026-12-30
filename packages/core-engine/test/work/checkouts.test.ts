import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NULL_DEVICE, runGit, tempDir } from '@railhand/core-testkit';
import { createLogger } from '../../src/log/logger.ts';
import { Masker } from '../../src/log/mask.ts';
import { fixedClock } from '@railhand/core-testkit';
import { createCheckout, releaseCheckout, stripCredentials } from '../../src/work/checkouts.ts';
import { workPaths } from '../../src/work/layout.ts';

const REAL_URL = 'https://github.yourcompany.example/team-a/common-lib.git';
const GIT_ENV = { GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: '1' };

/** A local repository with one commit on `main`, and a bare repository that has the commit too. */
async function makeRepos(t: Parameters<typeof tempDir>[0]): Promise<{ local: string; bare: string; root: string }> {
  const root = await tempDir(t);
  const local = join(root, 'local');
  const bare = join(root, 'remote.git');
  await runGit(['init', '-b', 'main', local]);
  await writeFile(join(local, 'a.txt'), 'one\n');
  await runGit(['add', '.'], { cwd: local });
  await runGit(['commit', '-m', 'first'], { cwd: local });
  await runGit(['init', '--bare', '-b', 'main', bare]);
  await runGit(['push', bare, 'main'], { cwd: local });
  await runGit(['remote', 'add', 'origin', REAL_URL], { cwd: local });
  return { local, bare, root };
}

function captureLogger(lines: string[]) {
  return createLogger({ clock: fixedClock('2026-10-28T10:00:00Z'), masker: new Masker(), stdout: (line) => lines.push(line) });
}

test('TC-809 the checkout is a full clone and origin is the real remote URL', async (t) => {
  const { local } = await makeRepos(t);
  const workDir = await tempDir(t);
  const result = await createCheckout({ workDir, subTaskKey: 'TASK-0001-01', sourceUrl: local, remoteUrl: REAL_URL, baseBranch: 'main', branch: 'ai/TASK-0001-01', env: GIT_ENV });
  assert.equal(result.dir, workPaths(workDir).checkoutDir('TASK-0001-01'));
  assert.equal(result.created, true);
  assert.equal((await stat(join(result.dir, '.git'))).isDirectory(), true);
  assert.equal((await runGit(['remote', 'get-url', 'origin'], { cwd: result.dir })).trim(), REAL_URL);
  assert.equal((await runGit(['rev-parse', '--is-shallow-repository'], { cwd: result.dir })).trim(), 'false');
  assert.equal((await runGit(['branch', '--show-current'], { cwd: result.dir })).trim(), 'ai/TASK-0001-01');
  assert.equal(await readFile(join(result.dir, 'a.txt'), 'utf8'), 'one\n');
  const again = await createCheckout({ workDir, subTaskKey: 'TASK-0001-01', sourceUrl: local, remoteUrl: REAL_URL, env: GIT_ENV });
  assert.equal(again.created, false);
});

test('TC-809 a clone of a repository on a feature branch starts from the base branch, and a half made folder is replaced', async (t) => {
  const { local } = await makeRepos(t);
  await runGit(['checkout', '-b', 'feature-x'], { cwd: local });
  await writeFile(join(local, 'feature.txt'), 'f\n');
  await runGit(['add', '.'], { cwd: local });
  await runGit(['commit', '-m', 'feature'], { cwd: local });
  const workDir = await tempDir(t);
  const half = workPaths(workDir).checkoutDir('TASK-0002-01');
  await mkdir(half, { recursive: true });
  await writeFile(join(half, 'stray.txt'), 'x');
  const { dir } = await createCheckout({ workDir, subTaskKey: 'TASK-0002-01', sourceUrl: local, baseBranch: 'main', env: GIT_ENV });
  assert.equal(dir, half);
  assert.equal(await stat(join(dir, 'stray.txt')).then(() => true, () => false), false);
  assert.equal(await stat(join(dir, 'feature.txt')).then(() => true, () => false), false);
  await assert.rejects(createCheckout({ workDir, subTaskKey: '../escape', sourceUrl: local }), { name: 'OrchError' });
});

test('TC-809 stripCredentials removes user and password of a URL and keeps scp style URLs', () => {
  assert.equal(stripCredentials('https://x-access-token:abc@github.yourcompany.example/o/r.git'), 'https://github.yourcompany.example/o/r.git');
  assert.equal(stripCredentials('https://token@github.yourcompany.example/o/r.git'), 'https://github.yourcompany.example/o/r.git');
  assert.equal(stripCredentials('git@github.yourcompany.example:o/r.git'), 'git@github.yourcompany.example:o/r.git');
  assert.equal(stripCredentials('/local/path/repo'), '/local/path/repo');
});

test('TC-810 a checkout with an unpushed commit is kept and a warning is logged', async (t) => {
  const { local, bare } = await makeRepos(t);
  const workDir = await tempDir(t);
  const { dir } = await createCheckout({ workDir, subTaskKey: 'TASK-0003-01', sourceUrl: bare, baseBranch: 'main', branch: 'ai/part', env: GIT_ENV });
  await writeFile(join(dir, 'new.txt'), 'n\n');
  await runGit(['add', '.'], { cwd: dir });
  await runGit(['commit', '-m', 'local only'], { cwd: dir });
  const lines: string[] = [];
  const kept = await releaseCheckout({ workDir, subTaskKey: 'TASK-0003-01', logger: captureLogger(lines), env: GIT_ENV });
  assert.equal(kept.removed, false);
  assert.match(kept.reason ?? '', /not on the remote/);
  assert.equal(await stat(dir).then(() => true, () => false), true);
  const warning = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
  assert.equal(warning.level, 'warn');
  assert.equal(warning.subTaskKey, 'TASK-0003-01');
  await runGit(['push', 'origin', 'ai/part'], { cwd: dir });
  const removed = await releaseCheckout({ workDir, subTaskKey: 'TASK-0003-01', logger: captureLogger(lines), env: GIT_ENV });
  assert.deepEqual(removed, { removed: true });
  assert.equal(await stat(dir).then(() => true, () => false), false);
  assert.ok(local.length > 0);
});

test('TC-810 a checkout with an uncommitted change is kept, and a missing checkout is fine', async (t) => {
  const { bare } = await makeRepos(t);
  const workDir = await tempDir(t);
  const { dir } = await createCheckout({ workDir, subTaskKey: 'TASK-0004-01', sourceUrl: bare, baseBranch: 'main', env: GIT_ENV });
  await writeFile(join(dir, 'untracked.txt'), 'u\n');
  const lines: string[] = [];
  const kept = await releaseCheckout({ workDir, subTaskKey: 'TASK-0004-01', logger: captureLogger(lines), env: GIT_ENV });
  assert.equal(kept.removed, false);
  assert.match(kept.reason ?? '', /uncommitted/);
  assert.equal(lines.length, 1);
  const none = await releaseCheckout({ workDir, subTaskKey: 'TASK-9999-01', logger: captureLogger(lines), env: GIT_ENV });
  assert.deepEqual(none, { removed: false, reason: 'missing' });
  assert.equal(lines.length, 1);
});

test('TC-836 checkouts in a given folder are separate clones and one can go without the other', async (t) => {
  const { bare } = await makeRepos(t);
  const workDir = await tempDir(t);
  const checkoutsDir = join(await tempDir(t), 'railhand-checkouts');
  const logger = captureLogger([]);
  const make = (subTaskKey: string) => createCheckout({ workDir, checkoutsDir, subTaskKey, sourceUrl: bare, baseBranch: 'main', branch: `ai/${subTaskKey}`, env: GIT_ENV });
  const [first, second] = await Promise.all([make('TASK-0001-01'), make('TASK-0002-01')]);
  assert.equal(first.dir, join(checkoutsDir, 'TASK-0001-01'));
  assert.equal(second.dir, join(checkoutsDir, 'TASK-0002-01'));
  assert.equal((await runGit(['branch', '--show-current'], { cwd: first.dir })).trim(), 'ai/TASK-0001-01');
  assert.equal((await runGit(['branch', '--show-current'], { cwd: second.dir })).trim(), 'ai/TASK-0002-01');
  assert.equal(await stat(join(workDir, 'checkouts', 'TASK-0001-01')).then(() => true, () => false), false);
  assert.deepEqual(await releaseCheckout({ workDir, checkoutsDir, subTaskKey: 'TASK-0001-01', logger, env: GIT_ENV }), { removed: true });
  assert.equal(await stat(second.dir).then(() => true, () => false), true);
});

test('TC-867 an existing checkout of another repository or branch is refused and never deleted', async (t) => {
  const { local, bare } = await makeRepos(t);
  const workDir = await tempDir(t);
  const options = { workDir, subTaskKey: 'TASK-0001-01', sourceUrl: bare, baseBranch: 'main', branch: 'ai/part', env: GIT_ENV };
  const { dir } = await createCheckout(options);
  await writeFile(join(dir, 'work.txt'), 'not committed\n');
  const refused = (changed: Partial<typeof options>, message: RegExp) =>
    assert.rejects(createCheckout({ ...options, ...changed }), (error: Error & { kind?: string }) => {
      assert.equal(error.kind, 'permanent');
      assert.ok(error.message.includes(dir), error.message);
      assert.match(error.message, message);
      return true;
    });
  await refused({ sourceUrl: local }, /another repository/);
  await refused({ branch: 'ai/other' }, /branch ai\/part and not on ai\/other/);
  await runGit(['checkout', '--detach'], { cwd: dir });
  await refused({}, /detached HEAD and not on ai\/part/);
  assert.equal(await readFile(join(dir, 'work.txt'), 'utf8'), 'not committed\n');
});

test('TC-867 a checkout in an open rebase of its branch, and a detached review checkout, are used again', async (t) => {
  const { bare } = await makeRepos(t);
  const workDir = await tempDir(t);
  const options = { workDir, subTaskKey: 'TASK-0001-01', sourceUrl: bare, baseBranch: 'main', branch: 'ai/part', env: GIT_ENV };
  const { dir } = await createCheckout(options);
  for (const [branch, text] of [['ai/part', 'part\n'], ['moved', 'other\n']] as const) {
    if (branch === 'moved') await runGit(['checkout', '-b', branch, 'main'], { cwd: dir });
    await writeFile(join(dir, 'a.txt'), text);
    await runGit(['commit', '-am', branch], { cwd: dir });
  }
  await runGit(['checkout', 'ai/part'], { cwd: dir });
  await assert.rejects(runGit(['rebase', 'moved'], { cwd: dir }), 'the rebase stops at a conflict');
  assert.equal((await createCheckout(options)).created, false);
  await runGit(['rebase', '--abort'], { cwd: dir });
  await runGit(['checkout', '--detach'], { cwd: dir });
  assert.equal((await createCheckout({ ...options, detached: true })).created, false);
});

test('TC-867 releaseCheckout keeps a checkout that is on another branch than the one of the part', async (t) => {
  const { bare } = await makeRepos(t);
  const workDir = await tempDir(t);
  const { dir } = await createCheckout({ workDir, subTaskKey: 'TASK-0001-01', sourceUrl: bare, baseBranch: 'main', env: GIT_ENV });
  const lines: string[] = [];
  const release = { workDir, subTaskKey: 'TASK-0001-01', logger: captureLogger(lines), env: GIT_ENV };
  const kept = await releaseCheckout({ ...release, branch: 'ai/part' });
  assert.equal(kept.removed, false);
  assert.match(kept.reason ?? '', /branch main and not on ai\/part/);
  assert.equal((await stat(dir)).isDirectory(), true);
  assert.equal((await releaseCheckout({ ...release, branch: 'main' })).removed, true);
});

test('a temp clone that an earlier run left is removed by the next checkout and by the release of the checkout', async (t) => {
  const { local } = await makeRepos(t);
  const workDir = await tempDir(t);
  const root = workPaths(workDir).checkoutsDir;
  const leave = async (name: string): Promise<void> => {
    await mkdir(join(root, name, '.git'), { recursive: true });
    await writeFile(join(root, name, '.git', 'config'), 'half a clone\n');
  };
  const left = ['.TASK-0001-01.0a1b2c3d.tmp', '.TASK-0001-02.0a1b2c3d.tmp'];
  for (const name of left) await leave(name);
  await createCheckout({ workDir, subTaskKey: 'TASK-0001-01', sourceUrl: local, remoteUrl: REAL_URL, env: GIT_ENV });
  assert.deepEqual((await readdir(root)).sort(), ['.TASK-0001-02.0a1b2c3d.tmp', 'TASK-0001-01']);
  await leave(left[0] ?? '');
  await releaseCheckout({ workDir, subTaskKey: 'TASK-0001-01', logger: captureLogger([]), env: GIT_ENV });
  assert.ok(!(await readdir(root)).includes('.TASK-0001-01.0a1b2c3d.tmp'));
});
