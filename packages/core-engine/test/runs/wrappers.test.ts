import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NULL_DEVICE, runGit, tempDir } from '@railhand/core-testkit';
import { exec } from '../../src/platform/exec.ts';
import { resolveExecutable } from '../../src/platform/exec-resolve.ts';
import { prependPath, snapshotEnv } from '../../src/runs/sandbox.ts';
import { BLOCK_MESSAGE, findRealGit, renderGhWrapper, renderGitWrapper, wrapperFiles, writeWrappers } from '../../src/runs/wrappers.ts';

const windows = process.platform === 'win32';
const GIT_CONFIG = { GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@yourcompany.example', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@yourcompany.example' };

async function setup(t: Parameters<typeof tempDir>[0]): Promise<{ bin: string; repo: string; env: Record<string, string> }> {
  const root = await tempDir(t);
  const bin = join(root, 'bin');
  const repo = join(root, 'repo');
  await runGit(['init', '-b', 'main', repo]);
  await writeFile(join(repo, 'a.txt'), 'one\n');
  await runGit(['add', '.'], { cwd: repo });
  const base = snapshotEnv(process.env);
  const realGit = await findRealGit(base);
  assert.ok(realGit !== undefined, 'git must be on PATH');
  await writeWrappers(bin, process.platform, realGit);
  return { bin, repo, env: { ...prependPath(base, bin), ...GIT_CONFIG } };
}

test('TC-618 the wrapper blocks git commit, passes git status and blocks gh', async (t) => {
  const { repo, env } = await setup(t);
  const commit = await exec('git', ['commit', '-m', 'x'], { cwd: repo, env });
  assert.equal(commit.exitCode, 1);
  assert.match(commit.stderr, /blocked by railhand/);
  const status = await exec('git', ['status', '--porcelain'], { cwd: repo, env });
  assert.equal(status.exitCode, 0);
  assert.match(status.stdout, /a\.txt/);
  const gh = await exec('gh', ['pr', 'list'], { cwd: repo, env });
  assert.equal(gh.exitCode, 1);
  assert.match(gh.stderr, /blocked by railhand/);
  assert.equal((await runGit(['log', '--oneline'], { cwd: repo }).catch(() => '')).trim(), '');
});

test('TC-618 the wrapper is found first on the PATH of the run', async (t) => {
  const { bin, env } = await setup(t);
  const found = await resolveExecutable('git', env);
  const expected = join(bin, windows ? 'git.cmd' : 'git');
  // On Windows the extension has the case of PATHEXT (`.CMD`), and the file system does not care.
  assert.equal(windows ? found?.toLowerCase() : found, windows ? expected.toLowerCase() : expected);
});

test('TC-618 git commit and git push are blocked after global options too', { skip: windows }, async (t) => {
  const { repo, env } = await setup(t);
  const cases = [
    ['-C', repo, 'commit', '-m', 'x'],
    ['-c', 'user.name=a', 'commit', '-m', 'x'],
    ['--no-pager', 'push', 'origin', 'main'],
    ['--git-dir', join(repo, '.git'), '--work-tree', repo, 'commit', '-m', 'x'],
    ['--git-dir=' + join(repo, '.git'), 'push'],
  ];
  for (const args of cases) {
    const result = await exec('git', args, { cwd: repo, env });
    assert.equal(result.exitCode, 1, args.join(' '));
    assert.match(result.stderr, /blocked by railhand/);
  }
});

test('TC-618 other git commands pass with their arguments, also a value that looks like a blocked word', { skip: windows }, async (t) => {
  const { repo, env } = await setup(t);
  const log = await exec('git', ['-C', repo, 'status', '--short'], { env });
  assert.equal(log.exitCode, 0);
  assert.match(log.stdout, /a\.txt/);
  const branch = await exec('git', ['branch', 'commit'], { cwd: repo, env });
  assert.equal(branch.exitCode, 128);
  const config = await exec('git', ['config', 'user.note', 'push'], { cwd: repo, env });
  assert.equal(config.exitCode, 0);
  const value = await exec('git', ['rev-parse', '--show-toplevel'], { cwd: repo, env });
  assert.equal(value.stdout.trim().endsWith('repo'), true);
});

test('TC-618 the wrapper files are executable on macOS and Linux and have the names of the system', async (t) => {
  const { bin } = await setup(t);
  const names = wrapperFiles(process.platform);
  assert.deepEqual(names, windows ? ['git.cmd', 'gh.cmd'] : ['git', 'gh']);
  for (const name of names) {
    const mode = (await stat(join(bin, name))).mode;
    if (!windows) assert.equal(mode & 0o111, 0o111);
  }
  assert.match(await readFile(join(bin, names[1]), 'utf8'), /blocked by railhand/);
});

test('TC-618 the text of the wrappers per system', () => {
  const sh = renderGitWrapper('linux', "/opt/it's/git");
  assert.match(sh, /^#!\/bin\/sh/);
  assert.ok(sh.includes("REAL_GIT='/opt/it'\\''s/git'"));
  assert.ok(sh.includes('commit|push'));
  assert.ok(renderGhWrapper('darwin').includes(BLOCK_MESSAGE));
  const cmd = renderGitWrapper('win32', 'C:\\Program Files\\Git\\cmd\\git.exe');
  assert.match(cmd, /^@echo off/);
  assert.ok(cmd.includes('"C:\\Program Files\\Git\\cmd\\git.exe" %*'));
  assert.match(cmd, /if \/I "%~1"=="commit"/);
  assert.ok(renderGhWrapper('win32').includes('exit /b 1'));
  assert.ok(renderGitWrapper('win32', 'C:\\x\\git.exe').includes('\r\n'));
});

test('TC-618 a git path that cmd.exe cannot hold in quotes is refused', () => {
  assert.throws(() => renderGitWrapper('win32', 'C:\\50%\\git.exe'), /not allowed/);
  assert.throws(() => renderGitWrapper('win32', 'C:\\a"b\\git.exe'), /not allowed/);
  assert.throws(() => renderGitWrapper('linux', ''), /real git/);
});

test('TC-618 findRealGit gives undefined when the env has no git', async () => {
  assert.equal(await findRealGit({ PATH: '/nonexistent-folder-x' }), undefined);
});
