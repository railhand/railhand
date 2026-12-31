import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import type { AgentRunInput, ModuleContext } from '@railhand/core-api';
import { createClaudeCodeRunner } from '../src/index.ts';
import { NEVER, setupRun, type RunSetup } from './helpers/setup.ts';

/** The reason to skip a test that needs a real POSIX shell, or `false`. */
function without(shell: string): string | false {
  if (process.platform === 'win32') return 'the test starts POSIX shells';
  const found = (process.env.PATH ?? '').split(delimiter).some((dir) => {
    try {
      accessSync(join(dir, shell), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
  return found ? false : `${shell} is not installed`;
}

/** Runs the module once and returns the environment that it gave to the CLI. */
async function runEnv(setup: RunSetup, input: Partial<AgentRunInput> = {}): Promise<Record<string, string>> {
  let env: Record<string, string> | undefined;
  const ctx: ModuleContext = {
    ...setup.ctx,
    exec: (command, args, options) => {
      env = options?.env;
      return setup.ctx.exec(command, args, options);
    },
  };
  await createClaudeCodeRunner({ ctx, command: setup.fake.command }).run({ ...setup.input, ...input }, NEVER);
  assert.ok(env, 'the module started the CLI');
  return env;
}

/** A home folder whose startup files of bash and zsh export `MARKER`, and a folder with a `git` and a `gh` wrapper. */
async function profileHome(setup: RunSetup): Promise<{ wrappers: string; env: Record<string, string> }> {
  const home = join(setup.root, 'home');
  const wrappers = join(setup.root, 'wrappers');
  await mkdir(home);
  await mkdir(wrappers);
  for (const file of ['.zshenv', '.zprofile', '.zshrc', '.zlogin', '.bashrc', '.bash_profile', '.profile']) {
    await writeFile(join(home, file), `export MARKER=from${file}\n`);
  }
  for (const name of ['git', 'gh']) {
    await writeFile(join(wrappers, name), '#!/bin/sh\n');
    await chmod(join(wrappers, name), 0o755);
  }
  const env = { ...setup.input.env, HOME: home, PATH: `${wrappers}${delimiter}${setup.input.env.PATH ?? ''}` };
  return { wrappers, env };
}

/**
 * Runs a script like the CLI runs a command of its Bash tool: a child of Node.js has a socket on stdin, and the socket
 * stays open. `bash` looks at this socket to decide whether it reads `~/.bashrc`.
 */
function shell(name: string, script: string, env: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(name, ['-c', script], { env, stdio: ['pipe', 'pipe', 'ignore'], timeout: 20_000 });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output += chunk;
    });
    child.on('error', reject);
    child.on('exit', () => child.stdin.end());
    child.on('close', () => {
      resolve(output.trim());
    });
  });
}

test('TC-1353 a run sets the shell variables, also against the input env and in a local run', async (t) => {
  const setup = await setupRun(t);
  const own = { ZDOTDIR: '/elsewhere', SHLVL: '0', CLAUDE_ENV_FILE: '/elsewhere/env.sh' };
  const cloud = await runEnv(setup, { env: { ...setup.input.env, ...own } });
  const local = await runEnv(setup, {
    env: { ...setup.input.env, ...own },
    model: 'local-model-1',
    localModel: { provider: 'splash', baseUrl: 'http://127.0.0.1:1', contextWindow: 1000, maxOutputTokens: 100, inputModalities: ['text'], laterSystem: false },
  });
  for (const env of [cloud, local]) {
    assert.equal(env.ZDOTDIR, '/dev/null');
    assert.equal(env.SHLVL, '1');
    assert.notEqual(env.CLAUDE_ENV_FILE, own.CLAUDE_ENV_FILE);
    assert.match(await readFile(env.CLAUDE_ENV_FILE ?? '', 'utf8'), /unset -f git gh/);
  }
});

for (const name of ['bash', 'zsh']) {
  test(`TC-1353 ${name} with the environment of a run reads no startup file of the user`, { skip: without(name) }, async (t) => {
    const setup = await setupRun(t);
    const { env } = await profileHome(setup);
    const output = await shell(name, 'echo "marker=${MARKER:-none}"', await runEnv(setup, { env }));
    assert.equal(output, 'marker=none');
  });

  test(`TC-1353 the setup file gives ${name} the git and gh wrappers back and removes the aliases of the profile`, { skip: without(name) }, async (t) => {
    const setup = await setupRun(t);
    const { wrappers, env } = await profileHome(setup);
    const runEnvironment = await runEnv(setup, { env });
    const commands = await readFile(runEnvironment.CLAUDE_ENV_FILE ?? '', 'utf8');
    // The CLI puts the copied functions and aliases first, then the text of the file, then the command of the agent.
    const profile = 'git() { echo profile; }\ngh() { echo profile; }\nalias ll="ls -l"\n';
    const output = await shell(name, `${profile}true && ${commands}\n: && command -v git; command -v gh; alias`, runEnvironment);
    assert.deepEqual(output.split('\n'), [join(wrappers, 'git'), join(wrappers, 'gh')]);
  });
}
