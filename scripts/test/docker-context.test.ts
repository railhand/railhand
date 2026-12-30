import assert from 'node:assert/strict';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { main, stageContext } from '../docker-context.ts';
import type { Runner, RunnerResult } from '../lib/pack.ts';
import { makeTree, pkg } from './helpers.ts';

const manifest = { railhand: { kind: 'module', id: 'x', coreApi: 1 } };
const CLI_FILES = ['dist/bin.js', 'dist/index.js', ...['local-markdown', 'local-atlassian', 'github-actions', 'service'].map((name) => `examples/config/${name}.yaml`)];

function tree(): Record<string, string> {
  return {
    'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/api', 'packages/mod', 'packages/other', 'packages/cli'] }),
    'packages/api/package.json': pkg({ name: '@s/api' }),
    'packages/mod/package.json': pkg({ name: '@s/mod', dependencies: { '@s/api': '0.1.0' }, ...manifest }),
    'packages/other/package.json': pkg({ name: '@s/other', ...manifest }),
    'packages/cli/package.json': pkg({ name: '@s/cli', dependencies: { '@s/mod': '0.1.0', '@s/api': '0.1.0' } }),
    'packages/cli/Dockerfile': 'FROM scratch\n',
    'packages/cli/.dockerignore': '*.md\n',
  };
}

interface Call {
  args: string[];
  cwd: string;
}

/** A runner that fakes `npm pack` and `npm install --package-lock-only`. */
function fakeRunner(calls: Call[], options: { failOffline?: boolean; lockCode?: number; packFiles?: string[] } = {}): Runner {
  return async (_command, args, run): Promise<RunnerResult> => {
    calls.push({ args, cwd: run.cwd });
    if (args[0] === 'pack') {
      const name = (JSON.parse(await readFile(join(run.cwd, 'package.json'), 'utf8')) as { name: string }).name;
      const files = options.packFiles ?? ['dist/index.js', ...(name === '@s/cli' ? CLI_FILES : [])];
      return { code: 0, stdout: JSON.stringify([{ filename: `${name.replace('@', '').replace('/', '-')}-0.1.0.tgz`, files: files.map((path) => ({ path })) }]), stderr: '' };
    }
    if (options.failOffline === true && args.includes('--offline')) return { code: 1, stdout: '', stderr: 'ENOTCACHED' };
    return { code: options.lockCode ?? 0, stdout: '', stderr: options.lockCode === undefined ? '' : 'boom' };
  };
}

async function stage(t: Parameters<typeof makeTree>[0], runner: Runner): Promise<{ code: number; log: string[]; out: string }> {
  const root = await makeTree(t, tree());
  const out = join(await makeTree(t, {}), 'context');
  const log: string[] = [];
  const code = await stageContext({ root, outDir: out, cliName: '@s/cli', run: runner, log: (line) => log.push(line), env: { PATH: '/bin' } });
  return { code, log, out };
}

test('TC-1004 stageContext packs only the closure of the cli and writes a package.json with relative tarball paths', async (t) => {
  const calls: Call[] = [];
  const { code, log, out } = await stage(t, fakeRunner(calls));
  assert.equal(code, 0, log.join('\n'));
  const packs = calls.filter((call) => call.args[0] === 'pack');
  assert.deepEqual(packs.map((call) => basename(call.cwd)).sort(), ['api', 'cli', 'mod']);
  const project = JSON.parse(await readFile(join(out, 'package.json'), 'utf8')) as { dependencies: Record<string, string>; overrides: Record<string, string> };
  assert.deepEqual(project.dependencies, { '@s/cli': 'file:tarballs/s-cli-0.1.0.tgz' });
  assert.deepEqual(project.overrides, { '@s/api': 'file:tarballs/s-api-0.1.0.tgz', '@s/mod': 'file:tarballs/s-mod-0.1.0.tgz' });
});

test('TC-1004 stageContext replaces its own old files and never removes other files of the out folder', async (t) => {
  const root = await makeTree(t, tree());
  const out = await makeTree(t, { 'keep.txt': 'mine\n', 'package.json': '{"old":true}\n' });
  await mkdir(join(out, 'tarballs'));
  await writeFile(join(out, 'tarballs', 'old.tgz'), 'old');
  const code = await stageContext({ root, outDir: out, cliName: '@s/cli', run: fakeRunner([]), log: () => undefined, env: { PATH: '/bin' } });
  assert.equal(code, 0);
  assert.equal(await readFile(join(out, 'keep.txt'), 'utf8'), 'mine\n');
  assert.equal(await stat(join(out, 'tarballs', 'old.tgz')).then(() => true, () => false), false);
  assert.match(await readFile(join(out, 'package.json'), 'utf8'), /file:tarballs/);
});

test('TC-1004 stageContext refuses an out folder in or around the repository and removes nothing', async (t) => {
  // The repository is one folder below the temp folder of the test, so that its parent folder is owned by the test too.
  const parent = await makeTree(t, Object.fromEntries(Object.entries(tree()).map(([name, content]) => [`repo/${name}`, content])));
  const root = join(parent, 'repo');
  const manifestText = await readFile(join(root, 'package.json'), 'utf8');
  const dockerfile = join(root, 'packages', 'cli', 'Dockerfile');
  for (const out of [root, join(root, 'packages', 'cli'), join(root, 'packages', 'new-folder'), parent]) {
    const log: string[] = [];
    const calls: Call[] = [];
    const code = await stageContext({ root, outDir: out, cliName: '@s/cli', run: fakeRunner(calls), log: (line) => log.push(line), env: { PATH: '/bin' } });
    assert.equal(code, 1, out);
    assert.match(log.join('\n'), /outside the repository/);
    assert.equal(calls.length, 0, 'npm did not run');
  }
  assert.equal(await readFile(join(root, 'package.json'), 'utf8'), manifestText);
  assert.equal(await readFile(dockerfile, 'utf8'), 'FROM scratch\n');
});

test('TC-1004 stageContext creates the lock file with npm in the context folder and copies the Dockerfile and .dockerignore', async (t) => {
  const calls: Call[] = [];
  const { code, out } = await stage(t, fakeRunner(calls));
  assert.equal(code, 0);
  const lock = calls.find((call) => call.args[0] === 'install');
  assert.ok(lock !== undefined);
  assert.equal(lock.cwd, out);
  for (const flag of ['--package-lock-only', '--ignore-scripts', '--offline']) assert.ok(lock.args.includes(flag), flag);
  assert.equal(await readFile(join(out, 'Dockerfile'), 'utf8'), 'FROM scratch\n');
  assert.equal(await readFile(join(out, '.dockerignore'), 'utf8'), '*.md\n');
});

test('TC-1004 stageContext tries the registry for the external libraries when the offline lock fails', async (t) => {
  const calls: Call[] = [];
  const { code, log } = await stage(t, fakeRunner(calls, { failOffline: true }));
  assert.equal(code, 0, log.join('\n'));
  const locks = calls.filter((call) => call.args[0] === 'install');
  assert.equal(locks.length, 2);
  assert.ok(locks[1]?.args.includes('--prefer-offline'));
});

test('TC-1004 stageContext fails when the lock file cannot be made, and when a tarball has no dist folder', async (t) => {
  const lockFail = await stage(t, fakeRunner([], { lockCode: 1 }));
  assert.equal(lockFail.code, 1);
  assert.match(lockFail.log.join('\n'), /npm install --package-lock-only failed/);
  const noDist = await stage(t, fakeRunner([], { packFiles: ['package.json'] }));
  assert.equal(noDist.code, 1);
  assert.match(noDist.log.join('\n'), /no dist folder/);
});

test('TC-1004 main needs the option --out', async () => {
  const log: string[] = [];
  assert.equal(await main([], (line) => log.push(line)), 2);
  assert.match(log.join('\n'), /--out/);
});
