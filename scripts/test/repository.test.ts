import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { main as buildTcIndexMain } from '../build-tc-index.ts';
import { REPO_ROOT } from '../lib/cli.ts';
import { exists, readJsonObject, readWorkspaceDirs } from '../lib/files.ts';
import { runCapture } from '../lib/run.ts';

// These tests look at the real repository: the package skeletons and the generated spec index.

const PACKS_AND_CLI = new Set(['prompts', 'best-practices', 'cli']);

test('every package has the files, scripts and export conditions that the plan asks for', async () => {
  const dirs = await readWorkspaceDirs(REPO_ROOT);
  assert.ok(dirs.length > 0, 'the workspaces list is empty');
  for (const dir of dirs) {
    const manifest = await readJsonObject(join(REPO_ROOT, dir, 'package.json'));
    const short = dir.split('/').at(-1) ?? dir;
    assert.equal(manifest.name, `@railhand/${short}`, dir);
    assert.equal(manifest.type, 'module', dir);
    assert.equal(manifest.license, 'Apache-2.0', dir);
    assert.deepEqual(manifest.engines, { node: '>=24.12' }, dir);
    const exportsField = manifest.exports as Record<string, Record<string, string>>;
    assert.deepEqual(Object.keys(exportsField['.'] ?? {}), ['source', 'types', 'default'], dir);
    assert.equal(exportsField['.']?.source, './src/index.ts', dir);
    const scripts = manifest.scripts as Record<string, string>;
    assert.equal(scripts.typecheck, 'tsc -p tsconfig.json --noEmit', dir);
    // Some packages add a step around tsc, for example core-api writes the schemas first (AC-104.2).
    assert.ok((scripts.build ?? '').includes('tsc -p tsconfig.build.json'), `${dir}: build script runs tsc`);
    const hasCoverage = (scripts.test ?? '').includes('--test-coverage-lines=90 --test-coverage-branches=80');
    assert.equal(hasCoverage, !PACKS_AND_CLI.has(short), `${dir}: coverage flags in the test script`);
    for (const file of ['tsconfig.json', 'tsconfig.build.json', 'src/index.ts', 'README.md', 'AGENTS.md', 'LICENSE']) {
      assert.ok(await exists(join(REPO_ROOT, dir, file)), `${dir}/${file}`);
    }
    assert.ok(await exists(join(REPO_ROOT, dir, 'test')), `${dir}/test`);
  }
});

test('all workspace packages can be imported by name with the source condition', async () => {
  const names: string[] = [];
  for (const dir of await readWorkspaceDirs(REPO_ROOT)) {
    names.push(String((await readJsonObject(join(REPO_ROOT, dir, 'package.json'))).name));
  }
  const code = `for (const name of ${JSON.stringify(names)}) await import(name);`;
  const result = await runCapture(process.execPath, ['--conditions=source', '--input-type=module', '-e', code], REPO_ROOT);
  assert.equal(result.code, 0, result.stderr);
});

test('docs/spec/tc-index.json matches the spec in docs/spec', async () => {
  const logs: string[] = [];
  assert.equal(await buildTcIndexMain(['--check'], (line) => logs.push(line)), 0, logs.join('\n'));
});

test('docs/tasks-done.json is a list of task IDs that starts with T-00', async () => {
  const done = JSON.parse(await readFile(join(REPO_ROOT, 'docs', 'tasks-done.json'), 'utf8')) as unknown;
  assert.ok(Array.isArray(done));
  assert.equal(done[0], 'T-00');
});

interface Workflow {
  on: Record<string, unknown>;
  jobs: Record<string, { strategy?: { matrix: { include: { os: string; node: string }[] } }; steps?: { run?: string }[] }>;
}

async function workflow(name: string): Promise<Workflow> {
  return parse(await readFile(join(REPO_ROOT, '.github', 'workflows', name), 'utf8')) as Workflow;
}

test('ci.yml runs the gates on Node.js 26 for three systems and on Node.js 24.12 for Linux', async () => {
  const ci = await workflow('ci.yml');
  const matrix = ci.jobs.checks?.strategy?.matrix.include ?? [];
  assert.deepEqual(
    matrix.map((entry) => `${entry.node} ${entry.os}`),
    ['26 ubuntu-latest', '26 macos-latest', '26 windows-latest', '24.12 ubuntu-latest'],
  );
  const commands = (ci.jobs.checks?.steps ?? []).map((step) => step.run);
  for (const command of ['npm run typecheck', 'npm run lint', 'npm test', 'npm run test:scripts', 'npm run check:repo', 'npm run build', 'npm run e2e:fast']) {
    assert.ok(commands.includes(command), command);
  }
  assert.ok(commands.includes('node scripts/install-gitleaks.ts'));
  assert.ok(ci.jobs['supply-chain']?.steps?.some((step) => step.run === 'npm audit signatures'));
  assert.ok(ci.jobs['pack-smoke'] !== undefined);
});

test('ci.yml sets the compile cache of Node.js for the e2e step only, not for the coverage steps', async () => {
  const ci = parse(await readFile(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')) as { env?: unknown; jobs: { checks: { env?: unknown; steps: { run?: string; env?: Record<string, string> }[] } } };
  assert.equal(ci.env, undefined);
  assert.equal(ci.jobs.checks.env, undefined);
  const cached = ci.jobs.checks.steps.filter((step) => step.env?.NODE_COMPILE_CACHE !== undefined);
  assert.deepEqual(cached.map((step) => step.run), ['npm run e2e:fast']);
});

test('e2e:fast runs two test files at the same time, and the test with a time limit (TC-2216) alone after them', async () => {
  const { scripts } = (await readJsonObject(join(REPO_ROOT, 'package.json'))) as { scripts: Record<string, string> };
  assert.deepEqual(scripts['e2e:fast']?.split(' && '), [
    'node --test --conditions=source --test-concurrency=2 "e2e/fast/*.test.ts"',
    'node --test --conditions=source "e2e/fast/alone/*.test.ts"',
  ]);
  assert.ok(await exists(join(REPO_ROOT, 'e2e', 'fast', 'alone', 'idle.test.ts')));
});

test('e2e-jvm.yml runs on pull requests to main and release.yml runs only for v tags', async () => {
  const jvm = await workflow('e2e-jvm.yml');
  assert.deepEqual(jvm.on.pull_request, { branches: ['main'] });
  const release = await workflow('release.yml');
  assert.deepEqual(release.on, { push: { tags: ['v*'] } });
});

interface FlagJob {
  needs?: string;
  if?: string;
  permissions?: Record<string, string>;
  steps: { run?: string; uses?: string }[];
}

test('the nightly flag check installs the agent CLIs only in a job that cannot write issues', async () => {
  const text = await readFile(join(REPO_ROOT, '.github', 'workflows', 'agent-cli-flags.yml'), 'utf8');
  const { permissions, jobs } = parse(text) as { permissions: Record<string, string>; jobs: Record<string, FlagJob> };
  assert.deepEqual(permissions, { contents: 'read' });
  const installer = /npm (install|ci)\b|curl|wget|bash "/;
  const writers = Object.values(jobs).filter((job) => job.permissions?.issues === 'write');
  assert.equal(writers.length, 1, 'one job writes the issue');
  const report = writers[0];
  assert.ok(report);
  // The job with the token runs on a new machine and takes nothing from the installers but a text.
  assert.equal(report.needs, 'flags');
  assert.equal(report.if, 'failure()');
  assert.ok(report.steps.every((step) => step.uses === undefined && !installer.test(step.run ?? '')), 'the report job installs nothing');
  assert.ok(report.steps.every((step) => !(step.run ?? '').includes('${{')), 'the log text reaches the script only as a variable');
  assert.deepEqual(jobs.flags?.permissions, { contents: 'read' });
  assert.ok(jobs.flags.steps.some((step) => installer.test(step.run ?? '')));
});
