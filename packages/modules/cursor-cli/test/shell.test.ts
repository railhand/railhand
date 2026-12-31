import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import type { ModuleContext } from '@railhand/core-api';
import { createCursorCliRunner } from '../src/index.ts';
import { NEVER, setupRun, type RunSetup } from './helpers/setup.ts';

/** True when this test can start `zsh` of this computer. */
function hasZsh(): boolean {
  return (process.env.PATH ?? '').split(delimiter).some((dir) => {
    try {
      accessSync(join(dir, 'zsh'), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

const NO_ZSH = (process.platform === 'win32' && 'the test starts a POSIX shell') || (!hasZsh() && 'zsh is not installed');

/** Runs the module once and returns the environment that it gave to the CLI for the run. */
async function runEnv(setup: RunSetup, env: Record<string, string>): Promise<Record<string, string>> {
  let seen: Record<string, string> | undefined;
  const ctx: ModuleContext = {
    ...setup.ctx,
    exec: (command, args, options) => {
      if (args.includes('-p')) seen = options?.env;
      return setup.ctx.exec(command, args, options);
    },
  };
  await createCursorCliRunner({ ctx, command: setup.fake.command }).run({ ...setup.input, env }, NEVER);
  assert.ok(seen, 'the module started the CLI');
  return seen;
}

/** Starts `zsh` like the CLI 2026.12.14 does without a login shell. The CLI keeps what the shell has after its start. */
function cliShell(script: string, env: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('zsh', ['-o', 'extendedglob', '-ic', script], { env, stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output += chunk;
    });
    child.on('error', reject);
    child.on('close', () => {
      resolve(output.trim());
    });
  });
}

test('TC-1354 a run gets no login shell and no zsh startup files, also against the input env', async (t) => {
  const setup = await setupRun(t);
  const env = await runEnv(setup, { ...setup.input.env, ZDOTDIR: '/elsewhere', CURSOR_LOGIN_SHELL: '1' });
  assert.equal(env.ZDOTDIR, '/dev/null');
  assert.equal(env.CURSOR_LOGIN_SHELL, '0');
});

test('TC-1354 the zsh of a run reads no startup file of the user and keeps the git wrapper first', { skip: NO_ZSH }, async (t) => {
  const setup = await setupRun(t);
  const home = join(setup.root, 'home');
  const wrappers = join(setup.root, 'wrappers');
  await mkdir(home);
  await mkdir(wrappers);
  for (const file of ['.zshenv', '.zprofile', '.zshrc', '.zlogin']) {
    await writeFile(join(home, file), 'export MARKER=profile\ngit() { echo profile; }\n');
  }
  await writeFile(join(wrappers, 'git'), '#!/bin/sh\n');
  await chmod(join(wrappers, 'git'), 0o755);
  const env = await runEnv(setup, { ...setup.input.env, HOME: home, PATH: `${wrappers}${delimiter}${setup.input.env.PATH ?? ''}` });
  const output = await cliShell('echo "marker=${MARKER:-none}"; command -v git', env);
  assert.deepEqual(output.split('\n'), ['marker=none', join(wrappers, 'git')]);
});
