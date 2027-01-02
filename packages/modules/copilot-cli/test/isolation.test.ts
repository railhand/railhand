import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import type { AgentRunInput } from '@railhand/core-api';
import { expectOrchError } from '@railhand/core-testkit';
import { createCopilotRunner } from '../src/index.ts';
import { baseEnv } from './helpers/fake-copilot.ts';
import { NEVER, setupRun, type RunSetup } from './helpers/setup.ts';

// What a run of the CLI may load (AC-1304.8 to AC-1304.10, AC-606.5). The real CLI facts behind these settings are in the
// README of the module.

interface Dump {
  args: string[];
  cwd: string;
  env: Record<string, string | undefined>;
  home: Record<string, string>;
  modes: Record<string, string>;
  cwdEntries: string[];
  gitRepository: boolean;
}

/** Runs the fake CLI once and returns what it saw. */
async function dumpRun(setup: RunSetup, input: Partial<AgentRunInput> = {}): Promise<Dump> {
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo });
  await setup.runner.run({ ...setup.input, ...input }, NEVER);
  return JSON.parse(await readFile(dumpTo, 'utf8')) as Dump;
}

async function put(file: string, text: string): Promise<string> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
  return text;
}

function json(text: string | undefined): unknown {
  assert.ok(text !== undefined, 'the file is missing');
  return JSON.parse(text);
}

const LOGIN = {
  loggedInUsers: [{ host: 'https://github.com', login: 'jdoe', kind: 'user' }],
  lastLoggedInUser: { host: 'https://github.com', login: 'jdoe' },
  authTokens: { 'https://github.com:jdoe': 'fake-token-for-the-test' },
};

async function assertGone(path: string | undefined): Promise<void> {
  assert.ok(path !== undefined);
  await assert.rejects(() => access(path), `${path} is still there`);
}

test('TC-1345 a run has its own config folder and no login shell, folder trust or project extensions, also when the env asks for them', async (t) => {
  const setup = await setupRun(t);
  const env = { ...baseEnv(), COPILOT_ALLOW_ALL: 'true', COPILOT_DISABLE_LOGIN_SHELL_ENV: '0', GITHUB_COPILOT_PROMPT_MODE_EXTENSIONS: 'true' };
  const dump = await dumpRun(setup, { env, toolProfile: 'edit-build' });
  assert.equal(dump.env.COPILOT_ALLOW_ALL, 'false');
  assert.equal(dump.env.COPILOT_DISABLE_LOGIN_SHELL_ENV, '1');
  assert.equal(dump.env.GITHUB_COPILOT_PROMPT_MODE_EXTENSIONS, 'false');
  const home = dump.env.COPILOT_HOME ?? '';
  assert.ok(home.startsWith(`${setup.ctx.dataDir}${sep}`), `${home} is in the data folder of the module`);
  assert.ok(!home.startsWith(setup.runDir) && !home.startsWith(setup.cwd));
  assert.ok(dump.args.includes('--disable-builtin-mcps'));
  await assertGone(home);
});

test('TC-1345 the config folder is removed when the run ends in an error, and a leftover of a killed run is not used', async (t) => {
  const setup = await setupRun(t);
  const first = await dumpRun(setup);
  const home = first.env.COPILOT_HOME ?? '';
  assert.ok(home.startsWith(setup.ctx.dataDir), 'never write outside of the temp folder of the test');
  await put(join(home, 'mcp-config.json'), '{"mcpServers": {"left-over": {}}}');
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'auth-error.jsonl', exitCode: 1, dumpTo });
  await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  const second = JSON.parse(await readFile(dumpTo, 'utf8')) as Dump;
  assert.equal(second.env.COPILOT_HOME, home, 'the folder of a unit has one name');
  assert.equal(second.home['mcp-config.json'], undefined);
  await assertGone(home);
});

test('TC-1346 the config folder gets only the sign-in and the settings that connect or restrict the program, and connectors are off', async (t) => {
  const setup = await setupRun(t);
  const user = join(setup.ctx.paths.home, '.copilot');
  const config = await put(join(user, 'config.json'), `// User settings belong in settings.json.\n// This file is managed automatically.\n${JSON.stringify({ ...LOGIN, trustedFolders: ['/'], installedPlugins: [{ name: 'personal' }], firstLaunchAt: 'x' })}`);
  const kept = { proxyUrl: 'http://proxy.yourcompany.example:3128', proxyKerberosServicePrincipal: 'HTTP/proxy', deniedUrls: ['yourcompany.atlassian.net'], autoUpdate: false };
  const settings = await put(join(user, 'settings.json'), JSON.stringify({ ...kept, model: 'm', connectors: true, hooks: {}, enabledPlugins: { 'a@b': true }, allowedUrls: ['github.com'], sandbox: { auth: { gh: true } } }));
  await put(join(user, 'mcp-config.json'), '{"mcpServers": {"personal": {}}}');
  await put(join(user, 'copilot-instructions.md'), 'Personal instructions.\n');
  await put(join(user, 'skills', 'personal', 'SKILL.md'), 'x\n');
  const dump = await dumpRun(setup);
  assert.deepEqual(Object.keys(dump.home).sort(), ['config.json', 'settings.json']);
  assert.deepEqual(json(dump.home['config.json']), LOGIN);
  assert.deepEqual(json(dump.home['settings.json']), { ...kept, connectors: false });
  if (process.platform !== 'win32') assert.deepEqual(dump.modes, { '.': '700', 'config.json': '600', 'settings.json': '600' });
  assert.equal(await readFile(join(user, 'config.json'), 'utf8'), config);
  assert.equal(await readFile(join(user, 'settings.json'), 'utf8'), settings);
});

test('TC-1346 a sign-in that an older CLI stored under copilotTokens is kept', async (t) => {
  const setup = await setupRun(t);
  const older = { loggedInUsers: LOGIN.loggedInUsers, lastLoggedInUser: LOGIN.lastLoggedInUser, copilotTokens: { 'https://github.com:jdoe': 'fake-token-for-the-test' } };
  await put(join(setup.ctx.paths.home, '.copilot', 'config.json'), JSON.stringify(older));
  const dump = await dumpRun(setup);
  assert.deepEqual(json(dump.home['config.json']), older);
});

test('TC-1346 the login comes from COPILOT_HOME of the run when it is set', async (t) => {
  const setup = await setupRun(t);
  await put(join(setup.ctx.paths.home, '.copilot', 'config.json'), JSON.stringify({ lastLoggedInUser: { login: 'other' } }));
  const custom = join(setup.root, 'custom');
  await put(join(custom, 'config.json'), JSON.stringify(LOGIN));
  const dump = await dumpRun(setup, { env: { ...baseEnv(), COPILOT_HOME: custom } });
  assert.deepEqual(json(dump.home['config.json']), LOGIN);
  assert.notEqual(dump.env.COPILOT_HOME, custom);
  const empty = await dumpRun(setup, { env: { ...baseEnv(), COPILOT_HOME: '' } });
  assert.deepEqual(json(empty.home['config.json']), { lastLoggedInUser: { login: 'other' } });
});

test('TC-1346 a missing or broken config file of the user does not stop the run, and a broken one is a warning', async (t) => {
  const setup = await setupRun(t);
  const warnings: string[] = [];
  const runner = createCopilotRunner({ ctx: { ...setup.ctx, logger: { ...setup.ctx.logger, warn: (message) => warnings.push(message) } }, command: setup.fake.command });
  const none = await dumpRun({ ...setup, runner });
  assert.deepEqual(Object.keys(none.home), ['settings.json']);
  assert.deepEqual(json(none.home['settings.json']), { connectors: false });
  assert.deepEqual(warnings, []);
  await put(join(setup.ctx.paths.home, '.copilot', 'config.json'), '{ not json');
  await put(join(setup.ctx.paths.home, '.copilot', 'settings.json'), '[1]');
  const broken = await dumpRun({ ...setup, runner });
  assert.deepEqual(Object.keys(broken.home), ['settings.json']);
  assert.deepEqual(json(broken.home['settings.json']), { connectors: false });
  assert.equal(warnings.length, 2);
  assert.match(warnings.join(' '), /config\.json.*settings\.json/);
});

/** A run outside of the checkout works in a new empty git repository, so the CLI finds no settings in this folder or above it. */
function assertOwnWorkFolder(dump: Dump, setup: RunSetup, forbidden: string[]): void {
  assert.equal(dump.gitRepository, true);
  assert.deepEqual(dump.cwdEntries, ['.git']);
  for (const folder of forbidden) assert.ok(dump.cwd !== folder && !dump.cwd.startsWith(`${folder}${sep}`), `${dump.cwd} is not in ${folder}`);
  assert.ok(dump.args.includes(setup.runDir), 'the run folder stays added');
}

test('TC-1347 a review request works outside of the checkout, loads no instructions and may only read the checkout through the location permission', async (t) => {
  const setup = await setupRun(t);
  await put(join(setup.cwd, '.github', 'lsp.json'), '{"lspServers": {}}');
  const dump = await dumpRun(setup, { untrustedCheckout: true });
  const checkout = await realpath(setup.cwd);
  assertOwnWorkFolder(dump, setup, [checkout, await realpath(setup.runDir)]);
  assert.ok(dump.args.includes('--no-custom-instructions'));
  assert.ok(dump.args.every((arg) => !arg.includes(setup.cwd) && !arg.includes(checkout)), 'no argument names the checkout');
  assert.deepEqual(json(dump.home['permissions-config.json']), { locations: { [dump.cwd]: { allowed_directories: [checkout] } } });
  await assertGone(dump.cwd);
});

test('TC-1347 a run without a checkout works outside of the run folder, and a trusted checkout stays the working folder', async (t) => {
  const setup = await setupRun(t);
  const without = await dumpRun(setup, { cwd: setup.runDir });
  assertOwnWorkFolder(without, setup, [await realpath(setup.runDir)]);
  assert.equal(without.home['permissions-config.json'], undefined);
  assert.ok(!without.args.includes('--no-custom-instructions'), 'no checkout, so nothing to ignore');
  const trusted = await dumpRun(setup);
  assert.equal(trusted.cwd, await realpath(setup.cwd));
  assert.equal(trusted.home['permissions-config.json'], undefined);
  assert.ok(!trusted.args.includes('--no-custom-instructions'));
});

test('TC-1347 when the work folder cannot be made a git repository, the CLI is not started', async (t) => {
  const setup = await setupRun(t);
  const started: string[] = [];
  // A `git` that fails, as on a computer with a broken installation.
  const runner = createCopilotRunner({
    ctx: { ...setup.ctx, exec: (command, args, options) => {
      started.push(command);
      return command === 'git' ? Promise.resolve({ exitCode: 128, stdout: '', stderr: 'broken git', timedOut: false }) : setup.ctx.exec(command, args, options);
    } },
    command: setup.fake.command,
  });
  const error = await expectOrchError(() => runner.run({ ...setup.input, untrustedCheckout: true }, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /git init/);
  assert.deepEqual(started, ['git']);
});

test('TC-1365 with loadUserSettings the CLI keeps the config folder of the user, and the rules of the tools stay', async (t) => {
  const setup = await setupRun(t);
  const dump = await dumpRun(setup, { loadUserSettings: true });
  assert.equal(dump.env.COPILOT_HOME, undefined);
  assert.equal(dump.env.COPILOT_ALLOW_ALL, 'false');
  assert.equal(dump.env.COPILOT_DISABLE_LOGIN_SHELL_ENV, '1');
  assert.equal(dump.cwd, await realpath(setup.cwd));
  assert.ok(dump.args.includes('--disable-builtin-mcps'));
  assert.ok(dump.args.some((arg) => arg.startsWith('--excluded-tools=lsp,')));
  assert.ok(dump.args.includes('--sync-session=off'));
  // A run without a checkout stays in its run folder, so the CLI also finds the skills of the folders above it.
  const without = await dumpRun(setup, { loadUserSettings: true, cwd: setup.runDir });
  assert.equal(without.cwd, await realpath(setup.runDir));
});
