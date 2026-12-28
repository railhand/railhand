import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, win32 } from 'node:path';
import { test } from 'node:test';
import { NULL_DEVICE, runGit, tempDir } from '@railhand/core-testkit';
import { exec } from '../../src/platform/exec.ts';
import { prependPath, snapshotEnv } from '../../src/runs/sandbox.ts';
import { findRealGit, renderBashEnv, wrapperEnv, writeWrappers } from '../../src/runs/wrappers.ts';

const windows = process.platform === 'win32';
// A login shell of Git Bash goes to the home folder without `CHERE_INVOKING`.
const GIT_CONFIG = { GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: '1', CHERE_INVOKING: '1' };

test('TC-641 on Windows the wrapper folder also has shell scripts for Git Bash', async (t) => {
  const bin = join(await tempDir(t), 'bin');
  await writeWrappers(bin, 'win32', 'C:\\Program Files\\Git\\cmd\\git.exe');
  assert.deepEqual((await readdir(bin)).sort(), ['bash-env.sh', 'gh', 'gh.cmd', 'git', 'git.cmd']);
  const script = await readFile(join(bin, 'git'), 'utf8');
  assert.match(script, /^#!\/bin\/sh\n/);
  assert.ok(script.includes("REAL_GIT='C:/Program Files/Git/cmd/git.exe'"));
  assert.ok(!script.includes('\r'));
  assert.match(await readFile(join(bin, 'gh'), 'utf8'), /^#!\/bin\/sh\n[^\r]*blocked by railhand/);
});

test('TC-641 only a Windows run gets BASH_ENV, and it puts the wrapper folder first in the form of Git Bash', () => {
  const dir = 'C:\\Users\\j\\.railhand\\work\\sandbox-bin';
  assert.deepEqual(wrapperEnv({ Path: 'C:\\x' }, dir, 'win32'), { Path: `${dir};C:\\x`, BASH_ENV: 'C:/Users/j/.railhand/work/sandbox-bin/bash-env.sh' });
  assert.ok(renderBashEnv(dir).includes(`PATH='/c/Users/j/.railhand/work/sandbox-bin':"$PATH"`));
  assert.ok(!renderBashEnv(dir).includes('\r'));
  assert.deepEqual(wrapperEnv({ PATH: '/usr/bin' }, '/w/bin', 'linux'), { PATH: '/w/bin:/usr/bin' });
});

/** A shell as an agent tool starts it: a name for the message, the program and the arguments for one command. */
type Shell = [name: string, file: string, args: (command: string) => string[]];

/** `<root>\bin\bash.exe` of Git for Windows, the shell that the agent tools of Claude Code and pi start. */
async function gitBash(): Promise<string> {
  const shell = win32.normalize((await runGit(['var', 'GIT_SHELL_PATH'])).trim());
  return win32.join(shell, '..', '..', '..', 'bin', 'bash.exe');
}

async function shellsOfSystem(): Promise<Shell[]> {
  if (!windows) return [['sh -c', 'sh', (command) => ['-c', command]]];
  const bash = await gitBash();
  return [
    ['bash -c', bash, (command) => ['-c', command]],
    ['bash -lc', bash, (command) => ['-lc', command]],
    ['cmd', 'cmd.exe', (command) => ['/d', '/c', command]],
    ['powershell', 'powershell.exe', (command) => ['-NoProfile', '-NonInteractive', '-Command', `${command}; exit $LASTEXITCODE`]],
  ];
}

test('TC-642 each shell of the system uses the git and gh wrappers, on Windows also Git Bash, cmd and PowerShell', async (t) => {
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
  const env = { ...wrapperEnv(base, bin), ...GIT_CONFIG };
  if (windows) {
    // The control: with the wrapper folder first on PATH but without BASH_ENV, Git Bash finds another git.
    const bare = await exec(await gitBash(), ['-c', 'command -v git'], { cwd: repo, env: { ...prependPath(base, bin), ...GIT_CONFIG }, timeoutMs: 60_000 });
    assert.equal(bare.exitCode, 0, bare.stderr);
    assert.ok(!bare.stdout.includes(basename(root)), `without BASH_ENV Git Bash found ${bare.stdout}`);
  }
  for (const [name, file, args] of await shellsOfSystem()) {
    const run = (command: string): ReturnType<typeof exec> => exec(file, args(command), { cwd: repo, env, timeoutMs: 60_000 });
    for (const command of ['git commit -m x', 'gh pr list']) {
      const blocked = await run(command);
      assert.equal(blocked.exitCode, 1, `${name}: ${command} must fail. ${blocked.stdout}${blocked.stderr}`);
      assert.match(blocked.stderr, /blocked by railhand/, `${name}: ${command}`);
    }
    const status = await run('git status --porcelain');
    assert.equal(status.exitCode, 0, `${name}: ${status.stderr}`);
    assert.match(status.stdout, /a\.txt/, name);
  }
});
