import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { access, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { delimiter, join, sep } from 'node:path';
import { test } from 'node:test';
import type { AgentRunInput, ModuleContext } from '@railhand/core-api';
import { expectOrchError } from '@railhand/core-testkit';
import provider, { createCursorCliRunner, type CursorCliRunnerOptions } from '../src/index.ts';
import { isolateRun } from '../src/isolation.ts';
import { NEVER, setupRun, type RunSetup } from './helpers/setup.ts';

// What a run of the CLI may load (AC-1303.23, AC-606.5). The facts of the real CLI behind these settings are in the
// README of the module. Each test has its own temp folder as the home of the user.

const AUTH_ENV = 'MY_CURSOR_KEY';

/** A temp home folder of a user, and the input of a run that has this home. With `key`, the run has an API key. */
async function userHome(setup: RunSetup, key?: string): Promise<{ home: string; input: AgentRunInput }> {
  const home = join(setup.root, 'it\'s a home');
  await mkdir(home, { recursive: true });
  return { home, input: { ...setup.input, env: { ...setup.input.env, HOME: home, USERPROFILE: home, ...(key === undefined ? {} : { [AUTH_ENV]: key }) } } };
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(() => true, () => false);
}

/** Runs the module once and calls `during` with the environment of the CLI call, before the CLI starts. */
async function runWith(setup: RunSetup, input: AgentRunInput, options: Partial<CursorCliRunnerOptions>, during: (env: Record<string, string>) => Promise<void>): Promise<void> {
  let calls = 0;
  const ctx: ModuleContext = {
    ...setup.ctx,
    exec: async (command, args, execOptions) => {
      if (args.includes('-p')) {
        calls += 1;
        await during(execOptions?.env ?? {});
      }
      return setup.ctx.exec(command, args, execOptions);
    },
  };
  await createCursorCliRunner({ ctx, command: setup.fake.command, ...options }).run(input, NEVER);
  assert.equal(calls, 1, 'the module started the CLI');
}

test('TC-1360 a run with an API key has its own empty home with no link to the user, which also blocks the account plugins', async (t) => {
  const setup = await setupRun(t);
  const { home, input } = await userHome(setup, 'fake-key');
  let isolated = '';
  const env = { ...input.env, CURSOR_CONFIG_DIR: join(home, '.cursor'), CURSOR_DATA_DIR: join(home, '.cursor') };
  await runWith(setup, { ...input, env }, { authEnv: AUTH_ENV }, async (seen) => {
    isolated = seen.HOME ?? '';
    assert.ok(isolated.startsWith(`${setup.ctx.dataDir}${sep}`), `${isolated} is in the data folder of the module`);
    assert.equal(seen.CURSOR_CONFIG_DIR, join(isolated, '.cursor'));
    assert.equal(seen.CURSOR_DATA_DIR, join(isolated, '.cursor'));
    assert.equal(seen.ZDOTDIR, isolated);
    assert.equal(seen.CURSOR_LOGIN_SHELL, '0');
    assert.equal(seen.CURSOR_API_KEY, 'fake-key');
    // The CLI then keeps the login of the run in a file of the private home.
    assert.equal(seen.AGENT_CLI_CREDENTIAL_STORE, 'file');
    // A file in place of the folder: the CLI cannot write the plugins of the account there.
    assert.ok((await stat(join(isolated, '.cursor', 'plugins'))).isFile());
    const entries = await readdir(isolated, { recursive: true, withFileTypes: true });
    assert.deepEqual(entries.filter((entry) => entry.isSymbolicLink()).map((entry) => entry.name), []);
  });
  assert.equal(await exists(isolated), false);
  assert.deepEqual(await readdir(home), []);
});

test('TC-1360 the private home is removed when the run ends in an error, and a leftover of a killed run is not used', async (t) => {
  const setup = await setupRun(t);
  const { input } = await userHome(setup, 'fake-key');
  const first = await isolateRun(setup.ctx, input, AUTH_ENV);
  await writeFile(join(first.env.HOME ?? '', 'leftover'), 'x');
  await setup.fake.configure({ fixture: 'success.jsonl', exitCode: 1, stderr: 'Not logged in' });
  let isolated = '';
  await assert.rejects(runWith(setup, input, { authEnv: AUTH_ENV }, async (env) => {
    isolated = env.HOME ?? '';
    assert.equal(isolated, first.env.HOME);
    assert.equal(await exists(join(isolated, 'leftover')), false);
  }));
  assert.equal(await exists(isolated), false);
});

test('TC-1361 a run with the stored login keeps the home folder and gets its own folder for settings and data', async (t) => {
  const setup = await setupRun(t);
  const { home, input } = await userHome(setup);
  let config = '';
  await runWith(setup, input, {}, async (env) => {
    config = env.CURSOR_CONFIG_DIR ?? '';
    assert.equal(env.HOME, home);
    assert.equal(env.USERPROFILE, home);
    assert.equal(env.CURSOR_DATA_DIR, config);
    assert.ok(config.startsWith(`${setup.ctx.dataDir}${sep}`), `${config} is in the data folder of the module`);
    assert.deepEqual(await readdir(config), []);
    assert.equal(env.ZDOTDIR, '/dev/null');
    assert.equal(env.AGENT_CLI_CREDENTIAL_STORE, undefined);
    assert.equal(env.CURSOR_API_KEY, undefined);
  });
  assert.equal(await exists(config), false);
  assert.deepEqual(await readdir(home), [], 'the module writes nothing into the home of the user');
});

test('TC-1362 the startup files of the private home give the home of the user back, also with a quote in its path', async (t) => {
  const setup = await setupRun(t);
  const { input } = await userHome(setup, 'fake-key');
  const quoted = `'${setup.root}${sep}it'\\''s a home'`;
  const linux = await isolateRun(setup.ctx, input, AUTH_ENV, 'linux');
  assert.equal(linux.env.USERPROFILE, undefined);
  for (const file of ['.zshenv', '.bashrc']) assert.equal(await readFile(join(linux.env.HOME ?? '', file), 'utf8'), `export HOME=${quoted}\n`);
  const windows = await isolateRun(setup.ctx, input, AUTH_ENV, 'win32');
  assert.equal(windows.env.USERPROFILE, windows.env.HOME);
  assert.equal(await readFile(join(windows.env.HOME ?? '', '.bashrc'), 'utf8'), `export HOME=${quoted}\nexport USERPROFILE=${quoted}\n`);
  await windows.remove();
});

/** True when this test can start the shell of this computer. It only looks for the program and starts no shell. */
function hasShell(shell: string): boolean {
  return process.platform !== 'win32' && (process.env.PATH ?? '').split(delimiter).some((dir) => {
    try {
      accessSync(join(dir, shell), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

for (const shell of ['zsh', 'bash']) {
  test(`TC-1362 a ${shell} command of the agent gets the home of the user again`, { skip: !hasShell(shell) && `${shell} is not available` }, async (t) => {
    const setup = await setupRun(t);
    const { home, input } = await userHome(setup, 'fake-key');
    await runWith(setup, input, { authEnv: AUTH_ENV }, (env) => {
      // The CLI starts the shell of the user as interactive, without a login, and keeps its exports for each command.
      const result = spawnSync(shell, ['-ic', 'printf %s "$HOME"'], { env, encoding: 'utf8', timeout: 20_000 });
      assert.equal(result.stdout, home);
      return Promise.resolve();
    });
  });
}

test('TC-1363 with loadUserSettings the CLI keeps the home and the config folder of the user, and gets the API key of authEnv', async (t) => {
  const setup = await setupRun(t);
  const { home, input } = await userHome(setup, 'fake-key');
  await runWith(setup, { ...input, loadUserSettings: true }, { authEnv: AUTH_ENV }, (env) => {
    assert.equal(env.HOME, home);
    assert.equal(env.CURSOR_CONFIG_DIR, undefined);
    assert.equal(env.CURSOR_DATA_DIR, undefined);
    assert.equal(env.AGENT_CLI_CREDENTIAL_STORE, undefined);
    assert.equal(env.ZDOTDIR, '/dev/null');
    assert.equal(env.CURSOR_API_KEY, 'fake-key');
    return Promise.resolve();
  });
});

test('TC-1738 a run with an empty variable of cursorCli.authEnv does not start, and doctor fails', async (t) => {
  const setup = await setupRun(t);
  const { input } = await userHome(setup, '');
  const runner = createCursorCliRunner({ ctx: setup.ctx, command: setup.fake.command, authEnv: AUTH_ENV });
  const error = await expectOrchError(() => runner.run(input, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /MY_CURSOR_KEY.*empty or not set/);
  assert.equal(await readFile(join(setup.runDir, 'agent.log'), 'utf8'), '', 'the CLI wrote nothing, because it did not start');
  const config = provider.configSchema.parse({ cursorCli: { command: setup.fake.command, authEnv: AUTH_ENV } });
  const result = await provider.check(await provider.create(config, setup.ctx));
  assert.equal(result.ok, false);
  assert.match(result.message, /MY_CURSOR_KEY is empty or not set/);
});

test('TC-1739 doctor warns that a run with the stored login loads the settings of the user, and authEnv with a key ends the warning', async (t) => {
  const setup = await setupRun(t);
  const ctx: ModuleContext = { ...setup.ctx, secrets: { get: (name) => Promise.resolve(name === AUTH_ENV ? 'fake-key' : undefined) } };
  const check = async (block: Record<string, unknown>): ReturnType<typeof provider.check> => {
    const config = provider.configSchema.parse({ cursorCli: { command: setup.fake.command, ...block } });
    return provider.check(await provider.create(config, ctx));
  };
  const stored = await check({});
  assert.equal(stored.ok, true);
  assert.equal(stored.warnings?.length, 1);
  assert.match(stored.warnings[0] ?? '', /rules, skills, hooks, plugins and MCP servers.*cursorCli\.authEnv/);
  const withKey = await check({ authEnv: AUTH_ENV });
  assert.equal(withKey.ok, true);
  assert.equal(withKey.warnings, undefined);
  assert.throws(() => provider.configSchema.parse({ cursorCli: { authEnv: 'not a name' } }));
});
