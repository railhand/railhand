import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rm, symlink, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGates } from '../../src/gates/runner.ts';
import type { GateProfile } from '../../src/gates/types.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

const PROFILE: GateProfile = { commands: { install: 'npm ci', lint: 'npm run lint', fastTest: 'npm test', architecture: 'npm run arch' } };
const FILES = { 'package.json': '{"name":"a"}\n', 'package-lock.json': '{}\n', 'src/a.ts': 'export {};\n', '.gitignore': 'node_modules/\n' };
const ALL = [2, 3, 4] as const;

test('TC-432 commands.install runs before the first gate command, and once for each state of the build and lock files', async (t) => {
  const repo = await makeRepo(t, FILES);
  const exec = new FakeExec();
  const run = async (): Promise<string[]> => {
    const before = exec.calls.length;
    await runGates(await gateInput(t, repo, { gates: ALL, profile: PROFILE }), gateDeps({ exec: exec.fn }));
    return exec.lines().slice(before);
  };
  const gates = ['npm run lint', 'npm test', 'npm run arch'];
  assert.deepEqual(await run(), ['npm ci', ...gates]);
  assert.deepEqual(await run(), gates);
  await writeFiles(repo, { 'src/a.ts': 'export const a = 1;\n' });
  assert.deepEqual(await run(), gates, 'a code change needs no new install');
  await writeFiles(repo, { 'package-lock.json': '{"v":2}\n' });
  assert.deepEqual(await run(), ['npm ci', ...gates], 'a changed lock file');
  await writeFiles(repo, { 'packages/b/package.json': '{"name":"b"}\n' });
  assert.deepEqual(await run(), ['npm ci', ...gates], 'a new build file');
  await rm(join(repo, 'package-lock.json'));
  assert.deepEqual(await run(), ['npm ci', ...gates], 'a deleted lock file');
});

test('TC-432 a new checkout, or another install command, runs the command again', async (t) => {
  const exec = new FakeExec();
  const run = async (repo: string, profile: GateProfile): Promise<void> => {
    await runGates(await gateInput(t, repo, { gates: [4], profile }), gateDeps({ exec: exec.fn }));
  };
  const first = await makeRepo(t, FILES);
  await run(first, PROFILE);
  await run(await makeRepo(t, FILES), PROFILE);
  await run(first, { commands: { ...PROFILE.commands, install: 'npm ci --ignore-scripts' } });
  assert.deepEqual(exec.lines(), ['npm ci', 'npm run arch', 'npm ci', 'npm run arch', 'npm ci --ignore-scripts', 'npm run arch']);
});

test('TC-432 the saved state is never written through a link', { skip: process.platform === 'win32' }, async (t) => {
  const repo = await makeRepo(t, FILES);
  await writeFiles(repo, { 'node_modules/victim': 'keep\n' });
  await symlink(join(repo, 'node_modules/victim'), join(repo, '.git/railhand-installed'));
  await runGates(await gateInput(t, repo, { gates: [4], profile: PROFILE }), gateDeps());
  assert.equal(await readFile(join(repo, 'node_modules/victim'), 'utf8'), 'keep\n');
});

test('TC-433 a failed install fails Gate 2 with the reason, the other code gates do not run, and Gate 5 still runs', async (t) => {
  const repo = await makeRepo(t, FILES);
  const exec = new FakeExec((call) => (call.line === 'npm ci' ? { exitCode: 1, stderr: 'ERR! lock file does not match' } : undefined));
  const input = await gateInput(t, repo, { gates: [2, 3, 4, 5], profile: PROFILE });
  const results = await runGates(input, gateDeps({ exec: exec.fn }));
  assert.deepEqual(results.map((result) => [result.gate, result.status]).slice(0, 3), [[2, 'FAILED'], [3, 'NOT_VERIFIED'], [4, 'NOT_VERIFIED']]);
  assert.equal(at(results, 3).gate, 5);
  assert.match(at(results, 0).reason, /commands\.install failed \(exit code 1\)/);
  assert.equal(at(results, 0).command, 'npm ci');
  assert.match(at(results, 0).excerpt, /lock file does not match/);
  assert.match(at(results, 1).reason, /commands\.install failed/);
  assert.equal(exec.lines().some((line) => line.startsWith('npm run') || line === 'npm test'), false);
  await runGates(input, gateDeps({ exec: exec.fn }));
  assert.equal(exec.lines().filter((line) => line === 'npm ci').length, 2, 'a failed install runs again');
});

test('TC-433 an install that times out is an ERROR and not a fix for the agent, and it has its own time limit', async (t) => {
  const repo = await makeRepo(t, FILES);
  const exec = new FakeExec(() => ({ exitCode: -1, timedOut: true }));
  const input = await gateInput(t, repo, { gates: [3], profile: { ...PROFILE, timeouts: { install: 5 } } });
  const result = at(await runGates(input, gateDeps({ exec: exec.fn })), 0);
  assert.deepEqual([result.gate, result.status, result.errorKind], [3, 'ERROR', 'transient']);
  assert.match(result.reason, /commands\.install failed \(timed out after 5 minutes\)/);
  assert.deepEqual(exec.lines(), ['npm ci']);
  assert.equal(at(exec.calls, 0).options.timeoutMs, 300_000);
});
