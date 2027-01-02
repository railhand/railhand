import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import type { Runner, RunnerResult } from '../lib/pack.ts';
import { checkDoctor, checkTarballFiles, closureOf, projectJson, readWorkspacePackages } from '../lib/pack.ts';
import { packSmoke } from '../pack-smoke.ts';
import { makeTree, pkg } from './helpers.ts';

const manifest = { railhand: { kind: 'module', id: 'x', coreApi: 1 } };

function tree(): Record<string, string> {
  return {
    'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/api', 'packages/mod', 'packages/login', 'packages/cli', 'packages/hidden'] }),
    'packages/api/package.json': pkg({ name: '@s/api' }),
    'packages/mod/package.json': pkg({ name: '@s/mod', dependencies: { '@s/api': '0.1.0' }, ...manifest }),
    'packages/login/package.json': pkg({ name: '@s/login', dependencies: { '@s/api': '0.1.0' }, ...manifest }),
    'packages/cli/package.json': pkg({ name: '@s/cli', dependencies: { '@s/mod': '0.1.0', '@s/api': '0.1.0', zod: '4.6.7' } }),
    'packages/hidden/package.json': pkg({ name: '@s/hidden', private: true }),
  };
}

test('TC-1001 readWorkspacePackages reads the names, the dependencies and the plugin flag', async (t) => {
  const root = await makeTree(t, tree());
  const packages = await readWorkspacePackages(root);
  assert.deepEqual(packages.map((entry) => entry.name), ['@s/api', '@s/mod', '@s/login', '@s/cli', '@s/hidden']);
  const mod = packages.find((entry) => entry.name === '@s/mod');
  assert.ok(mod);
  assert.equal(mod.plugin, true);
  assert.deepEqual(mod.dependencies, ['@s/api']);
  assert.equal(packages.find((entry) => entry.name === '@s/hidden')?.private, true);
  assert.equal(packages.find((entry) => entry.name === '@s/cli')?.plugin, false);
});

test('TC-1001 closureOf follows workspace dependencies only', async (t) => {
  const packages = await readWorkspacePackages(await makeTree(t, tree()));
  assert.deepEqual(closureOf('@s/cli', packages).map((entry) => entry.name).sort(), ['@s/api', '@s/cli', '@s/mod']);
  assert.throws(() => closureOf('@s/none', packages), /@s\/none/);
});

test('TC-1001 projectJson points every workspace package to its tarball with overrides', () => {
  const text = projectJson('@s/cli', { '@s/cli': '/t/cli.tgz', '@s/api': '/t/api.tgz' });
  const parsed = JSON.parse(text) as { dependencies: Record<string, string>; overrides: Record<string, string> };
  assert.deepEqual(parsed.dependencies, { '@s/cli': 'file:/t/cli.tgz' });
  assert.deepEqual(parsed.overrides, { '@s/api': 'file:/t/api.tgz' });
});

test('TC-1001 checkTarballFiles needs dist, and for the cli the bin and the four examples', () => {
  const lib = { name: '@s/api', isCli: false };
  assert.deepEqual(checkTarballFiles(lib, ['package.json', 'dist/index.js']), []);
  assert.match(checkTarballFiles(lib, ['package.json'])[0] ?? '', /@s\/api.*dist/);
  const cli = { name: '@s/cli', isCli: true };
  const good = ['dist/bin.js', 'dist/index.js', ...['local-markdown', 'local-atlassian', 'github-actions', 'service'].map((name) => `examples/config/${name}.yaml`)];
  assert.deepEqual(checkTarballFiles(cli, good), []);
  const findings = checkTarballFiles(cli, ['dist/index.js']);
  assert.ok(findings.some((line) => line.includes('dist/bin.js')));
  assert.ok(findings.some((line) => line.includes('examples/config/service.yaml')));
});

test('TC-1001 checkTarballFiles needs docs when the package folder has a docs folder (AC-2301.3)', () => {
  const lib = { name: '@s/api', isCli: false, hasDocs: true };
  assert.deepEqual(checkTarballFiles(lib, ['dist/index.js', 'docs/overview.md']), []);
  assert.match(checkTarballFiles(lib, ['dist/index.js'])[0] ?? '', /@s\/api.*docs/);
  assert.deepEqual(checkTarballFiles({ ...lib, hasDocs: false }, ['dist/index.js']), []);
});

const LISTING = [
  'Plugins:',
  '@s/mod 0.1.0 (module x, distribution)',
  '  sha256: abc',
  '@s/pack 0.1.0 (prompt-pack, distribution)',
  'Module checks:',
  '  x: ok (fine)',
].join('\n');

test('TC-1001 checkDoctor accepts a complete listing', () => {
  assert.deepEqual(checkDoctor(LISTING, ['@s/mod', '@s/pack'], ['@s/login']), []);
});

test('TC-1001 checkDoctor names a missing module, a login plugin that is listed and a start problem', () => {
  const missing = checkDoctor(LISTING, ['@s/mod', '@s/pack', '@s/other'], []);
  assert.equal(missing.length, 1);
  assert.match(missing[0] ?? '', /@s\/other is not listed/);
  assert.match(checkDoctor(`${LISTING}\n@s/login 0.1.0 (module y, plugins-dir)`, ['@s/mod'], ['@s/login']).join('\n'), /@s\/login must not be bundled/);
  assert.match(checkDoctor(`${LISTING}\nStart problem: a is listed but is not installed`, ['@s/mod'], []).join('\n'), /Start problem/);
  assert.match(checkDoctor(LISTING.replace('distribution', 'plugins-dir'), ['@s/mod'], []).join('\n'), /@s\/mod is not from the distribution/);
});

/** The line of `doctor` when `best-practices-library` reads the company pack from `plugins.dir`. */
const COMPANY_CHECK = '  best-practices-library: ok (Best practices are read from /home/plugins/yourcompany-best-practices)';

interface Call {
  command: string;
  args: string[];
  cwd: string;
  json?: string;
  env?: NodeJS.ProcessEnv;
}

/** What `npm pack --json` prints for the package of a folder. */
async function fakePack(cwd: string, byName: boolean): Promise<RunnerResult> {
  const name = (JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')) as { name: string }).name;
  const cli = name === '@s/cli';
  const files = ['package.json', 'dist/index.js', ...(cli ? ['dist/bin.js', ...['local-markdown', 'local-atlassian', 'github-actions', 'service'].map((entry) => `examples/config/${entry}.yaml`)] : [])];
  // Like npm, the pack takes a bundled dependency only from the `node_modules` folder of the package.
  const own = await readdir(join(cwd, 'node_modules')).catch(() => []);
  files.push(...own.map((entry) => `node_modules/${entry}/package.json`));
  const filename = `${name.replace('@', '').replace('/', '-')}-0.1.0.tgz`;
  const packed = { name, filename, files: files.map((path) => ({ path })) };
  // npm 12 prints an object with the package names as keys, older versions print a list.
  return { code: 0, stdout: JSON.stringify(byName ? { [name]: packed } : [packed]), stderr: '' };
}

/** The version of each package of the tree. */
const TREE_VERSION = (JSON.parse(pkg({})) as { version: string }).version;

/** `railhand --version` of the fake install. Every other call goes to `runner`. */
function answerVersion(version: string, runner: Runner): Runner {
  return (command, args, run) => (args[0] === '--version' ? Promise.resolve({ code: 0, stdout: `${version}\n`, stderr: '' }) : runner(command, args, run));
}

/** The answer of the installed `railhand` to `doctor` and to every call that has no own answer. */
function answerDoctor(args: string[], options: { doctor?: string; doctorCode?: number; companyDoctor?: string }): RunnerResult {
  // The run with the config that names the company pack. Its `plugin add` is answered before.
  if (args.at(-1)?.endsWith('company-config.yaml') === true) return { code: 1, stdout: options.companyDoctor ?? COMPANY_CHECK, stderr: '' };
  return { code: options.doctorCode ?? 0, stdout: options.doctor ?? LISTING, stderr: '' };
}

/** A runner that fakes npm and the installed `railhand`. `failOffline` makes the offline install fail. */
function fakeRunner(calls: Call[], options: { failOffline?: boolean; doctor?: string; doctorCode?: number; installCode?: number; byName?: boolean; addCode?: number; loadCode?: number; version?: string; companyDoctor?: string } = {}): Runner {
  return answerVersion(options.version ?? TREE_VERSION, async (command, args, run): Promise<RunnerResult> => {
    calls.push({ command, args, cwd: run.cwd, env: run.env, ...(args[0] === 'install' ? { json: await readFile(join(run.cwd, 'package.json'), 'utf8') } : {}) });
    if (command === process.execPath) return { code: options.loadCode ?? 0, stdout: '', stderr: 'ERR_MODULE_NOT_FOUND' };
    if (args[0] === 'plugin') return { code: options.addCode ?? 0, stdout: '', stderr: 'refused' };
    if (args[0] === 'pack') return await fakePack(run.cwd, options.byName === true);
    if (args[0] === 'install') {
      if (options.installCode !== undefined) return { code: options.installCode, stdout: '', stderr: 'boom' };
      if (options.failOffline === true && args.includes('--offline')) return { code: 1, stdout: '', stderr: 'ENOTCACHED' };
      const bin = join(run.cwd, 'node_modules', '.bin');
      await mkdir(bin, { recursive: true });
      // npm makes `railhand.cmd` on Windows, and the script checks for that name.
      await writeFile(join(bin, process.platform === 'win32' ? 'railhand.cmd' : 'railhand'), '#!/bin/sh\n', { mode: 0o755 });
      const cliDir = join(run.cwd, 'node_modules', '@s', 'cli');
      await mkdir(join(cliDir, 'dist'), { recursive: true });
      await mkdir(join(cliDir, 'examples', 'config'), { recursive: true });
      await writeFile(join(cliDir, 'dist', 'bin.js'), '');
      await writeFile(join(cliDir, 'examples', 'config', 'local-markdown.yaml'), 'mode: local\n');
      return { code: 0, stdout: 'added', stderr: '' };
    }
    return answerDoctor(args, options);
  });
}

async function makeRoot(t: Parameters<typeof makeTree>[0]): Promise<string> {
  return await makeTree(t, tree());
}

async function run(t: Parameters<typeof makeTree>[0], runner: Runner, extra: { root?: string } = {}): Promise<{ code: number; log: string[] }> {
  const log: string[] = [];
  const root = extra.root ?? (await makeRoot(t));
  const work = await makeTree(t, {});
  const code = await packSmoke({ root, workDir: work, cliName: '@s/cli', notBundled: ['@s/login'], run: runner, log: (line) => log.push(line), env: { PATH: '/bin' } });
  return { code, log };
}

test('TC-1001 packSmoke packs every public package, but installs only the cli closure', async (t) => {
  const calls: Call[] = [];
  const { code, log } = await run(t, fakeRunner(calls, { doctor: '@s/mod 0.1.0 (module x, distribution)' }));
  assert.equal(code, 0, log.join('\n'));
  const packs = calls.filter((call) => call.args[0] === 'pack');
  assert.deepEqual(packs.map((call) => basename(call.cwd)).sort(), ['api', 'cli', 'login', 'mod']);
  const install = calls.find((call) => call.args[0] === 'install');
  assert.ok(install !== undefined);
  assert.ok(install.json?.includes('s-mod-0.1.0.tgz') === true);
  assert.ok(install.json.includes('s-cli-0.1.0.tgz'));
  assert.ok(!install.json.includes('login'));
});

test('TC-1001 packSmoke passes when doctor lists the bundled plugins', async (t) => {
  const calls: Call[] = [];
  const { code, log } = await run(t, fakeRunner(calls, { doctor: '@s/mod 0.1.0 (module x, distribution)\nModule checks:\n  none' }));
  assert.equal(code, 0, log.join('\n'));
  const install = calls.find((call) => call.args[0] === 'install');
  assert.ok(install?.args.includes('--ignore-scripts') && install.args.includes('--offline'));
  assert.ok(log.some((line) => line.includes('offline')));
});

test('TC-1001 packSmoke reads the pack output of npm 12, an object with the package names as keys', async (t) => {
  const calls: Call[] = [];
  const { code, log } = await run(t, fakeRunner(calls, { doctor: '@s/mod 0.1.0 (module x, distribution)', byName: true }));
  assert.equal(code, 0, log.join('\n'));
  assert.ok(calls.find((call) => call.args[0] === 'install')?.json?.includes('s-mod-0.1.0.tgz'));
});

test('TC-1001 packSmoke falls back to the registry for the external libraries and says so', async (t) => {
  const calls: Call[] = [];
  const { code, log } = await run(t, fakeRunner(calls, { failOffline: true, doctor: '@s/mod 0.1.0 (module x, distribution)' }));
  assert.equal(code, 0, log.join('\n'));
  assert.equal(calls.filter((call) => call.args[0] === 'install').length, 2);
  assert.ok(calls.some((call) => call.args.includes('--prefer-offline')));
  assert.ok(log.some((line) => line.includes('not possible offline')));
});

test('TC-1001 packSmoke fails when the install fails or doctor ends with a bad exit code', async (t) => {
  assert.equal((await run(t, fakeRunner([], { installCode: 1 }))).code, 1);
  const bad = await run(t, fakeRunner([], { doctor: '@s/mod 0.1.0 (module x, distribution)', doctorCode: 2 }));
  assert.equal(bad.code, 1);
  assert.match(bad.log.join('\n'), /exit code 2/);
});

test('TC-1012 packSmoke fails when the installed railhand prints another version than its package', async (t) => {
  const { code, log } = await run(t, fakeRunner([], { doctor: '@s/mod 0.1.0 (module x, distribution)', version: '0.0.0-wrong' }));
  assert.equal(code, 1);
  assert.match(log.join('\n'), /FAIL: railhand --version printed "0\.0\.0-wrong" with exit code 0, not the version of @s\/cli/);
});

test('TC-1001 packSmoke fails when a tarball has no dist', async (t) => {
  const runner: Runner = async (command, args, options) => {
    if (args[0] === 'pack') return { code: 0, stdout: JSON.stringify([{ name: 'x', filename: 'x.tgz', files: [{ path: 'package.json' }] }]), stderr: '' };
    return await fakeRunner([])(command, args, options);
  };
  const { code, log } = await run(t, runner);
  assert.equal(code, 1);
  assert.match(log.join('\n'), /has no dist/);
});

test('TC-1001 packSmoke fails when a package has a docs folder that is not in its tarball', async (t) => {
  const root = await makeRoot(t);
  await mkdir(join(root, 'packages', 'api', 'docs'), { recursive: true });
  await writeFile(join(root, 'packages', 'api', 'docs', 'overview.md'), '# api\n');
  const { code, log } = await run(t, fakeRunner([]), { root });
  assert.equal(code, 1);
  assert.match(log.join('\n'), /FAIL: @s\/api: the tarball has no docs folder/);
});

test('TC-1001 packSmoke stops when the cli package is not in the workspace', async (t) => {
  const root = await makeTree(t, { 'package.json': JSON.stringify({ name: 'r', workspaces: [] }) });
  const { code, log } = await run(t, fakeRunner([]), { root });
  assert.equal(code, 1);
  assert.match(log.join('\n'), /@s\/cli/);
});

test('TC-1001 packSmoke reports a finding when npm pack prints text that is not JSON', async (t) => {
  const runner: Runner = async (command, args, options) => {
    if (args[0] === 'pack') return { code: 0, stdout: 'npm warn something\n', stderr: '' };
    return await fakeRunner([])(command, args, options);
  };
  const { code, log } = await run(t, runner);
  assert.equal(code, 1);
  assert.match(log.join('\n'), /FAIL: npm pack of @s\/\w+ printed no JSON/);
});

/** The same workspace, where the login plugin bundles the library `left` that the workspace installs at the root. */
function bundledTree(): Record<string, string> {
  return {
    ...tree(),
    'packages/login/package.json': pkg({ name: '@s/login', dependencies: { left: '1.0.0' }, bundleDependencies: ['left'], ...manifest }),
    'node_modules/left/package.json': pkg({ name: 'left' }),
  };
}

const BUNDLED_LISTING = { doctor: '@s/mod 0.1.0 (module x, distribution)' };

test('TC-1011 checkTarballFiles needs each bundled dependency in the tarball', () => {
  const login = { name: '@s/login', isCli: false, bundled: ['left'] };
  assert.deepEqual(checkTarballFiles(login, ['dist/index.js', 'node_modules/left/package.json']), []);
  assert.match(checkTarballFiles(login, ['dist/index.js']).join('\n'), /@s\/login: the tarball does not hold the bundled dependency left/);
});

test('TC-1011 packSmoke installs each login plugin with plugin add, loads it and removes the copies', async (t) => {
  const root = await makeTree(t, bundledTree());
  const calls: Call[] = [];
  const { code, log } = await run(t, fakeRunner(calls, BUNDLED_LISTING), { root });
  assert.equal(code, 0, log.join('\n'));
  const added = calls.find((call) => call.args[0] === 'plugin');
  assert.equal(added?.args[1], 'add');
  assert.equal(basename(added.args[2] ?? ''), 's-login-0.1.0.tgz');
  assert.ok(added.env?.RAILHAND__PLUGINS__DIR !== undefined);
  const loaded = calls.find((call) => call.command === process.execPath);
  assert.match(loaded?.args.at(-1) ?? '', /^file:.*\/s-login\/dist\/index\.js$/);
  assert.equal(existsSync(join(root, 'packages', 'login', 'node_modules', 'left')), false);
});

test('TC-1011 packSmoke fails when plugin add refuses a login plugin or the plugin does not load', async (t) => {
  const refused = await run(t, fakeRunner([], { ...BUNDLED_LISTING, addCode: 2 }), { root: await makeTree(t, bundledTree()) });
  assert.equal(refused.code, 1);
  assert.match(refused.log.join('\n'), /FAIL: plugin add of @s\/login ended with exit code 2: refused/);
  const broken = await run(t, fakeRunner([], { ...BUNDLED_LISTING, loadCode: 1 }), { root: await makeTree(t, bundledTree()) });
  assert.equal(broken.code, 1);
  assert.match(broken.log.join('\n'), /FAIL: @s\/login does not load after plugin add: ERR_MODULE_NOT_FOUND/);
});

test('TC-1011 packSmoke fails when a bundled dependency is not installed', async (t) => {
  const files = bundledTree();
  delete files['node_modules/left/package.json'];
  const { code, log } = await run(t, fakeRunner([], BUNDLED_LISTING), { root: await makeTree(t, files) });
  assert.equal(code, 1);
  assert.match(log.join('\n'), /the bundled dependency left is not installed/);
});

test('TC-1417 packSmoke adds a company best-practices pack with plugin add and runs doctor with it', async (t) => {
  const calls: Call[] = [];
  const { code, log } = await run(t, fakeRunner(calls, { doctor: '@s/mod 0.1.0 (module x, distribution)' }));
  assert.equal(code, 0, log.join('\n'));
  const added = calls.filter((call) => call.args[0] === 'plugin').at(-1);
  const source = added?.args[2] ?? '';
  const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8')) as { name: string; railhand: { kind: string } };
  assert.deepEqual([manifest.name, manifest.railhand.kind], ['@yourcompany/best-practices', 'best-practices-pack']);
  const doctor = calls.find((call) => call.args.at(-1)?.endsWith('company-config.yaml') === true && call.args[0] === 'doctor');
  assert.equal(doctor?.env?.RAILHAND__PLUGINS__DIR, added?.env?.RAILHAND__PLUGINS__DIR);
  assert.match(await readFile(doctor?.args.at(-1) ?? '', 'utf8'), /"pack": "@yourcompany\/best-practices"/);
});

test('TC-1417 packSmoke fails when the company pack is refused or is not read', async (t) => {
  const refused = await run(t, fakeRunner([], { doctor: '@s/mod 0.1.0 (module x, distribution)', addCode: 2 }));
  assert.equal(refused.code, 1);
  assert.match(refused.log.join('\n'), /FAIL: plugin add of @yourcompany\/best-practices ended with exit code 2: refused/);
  const notRead = await run(t, fakeRunner([], { doctor: '@s/mod 0.1.0 (module x, distribution)', companyDoctor: '  best-practices-library: failed (Cannot resolve the best-practices pack)' }));
  assert.equal(notRead.code, 1);
  assert.match(notRead.log.join('\n'), /FAIL: the installed railhand does not read the company best-practices pack from plugins\.dir/);
});
