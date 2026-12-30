import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runGates } from '../../src/gates/runner.ts';
import { exec as realExec } from '../../src/platform/exec.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

const ALLOW_ALL = `[extend]\nuseDefault = true\n[allowlist]\nregexes = ['''.*''']\n`;
const TOKEN = 'ghp_a8Kd93jLmQ2xZpR7vB4nC1wE6tY0uHsFgJ5k';

async function installed(): Promise<boolean> {
  try {
    return (await realExec('gitleaks', ['version'], { timeoutMs: 10_000 })).exitCode === 0;
  } catch {
    return false;
  }
}

const HAS_GITLEAKS = await installed();

test('TC-419 an allowlist that the agent adds to .gitleaks.toml does not hide a token (real gitleaks)', { skip: !HAS_GITLEAKS }, async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { '.gitleaks.toml': ALLOW_ALL, 'src/Token.kt': `val token = "${TOKEN}"\n` });
  const input = await gateInput(t, repo, { gates: [5], plan: { part: 1, touches: ['src/', '.gitleaks.toml'], task: 't' } });
  const gate = at(await runGates(input, gateDeps({ exec: realExec })), 0);
  assert.ok(gate.violations?.some((entry) => entry.rule === 'secret'), gate.reason);
});

test('TC-419 an allowlist in the .gitleaks.toml of the base commit still works (real gitleaks)', { skip: !HAS_GITLEAKS }, async (t) => {
  const repo = await makeRepo(t, { 'src/A.kt': 'class A\n', '.gitleaks.toml': ALLOW_ALL });
  await writeFiles(repo, { 'src/Token.kt': `val token = "${TOKEN}"\n` });
  const input = await gateInput(t, repo, { gates: [5] });
  const gate = at(await runGates(input, gateDeps({ exec: realExec })), 0);
  assert.ok(!gate.violations?.some((entry) => entry.rule === 'secret'), gate.reason);
  assert.equal(gate.checks.find((check) => check.id === 'secrets')?.status, 'PASSED');
});

test('TC-419 the scan gets the config of the base commit as a temp file outside the checkout, and it runs outside the checkout', async (t) => {
  const repo = await makeRepo(t, { 'src/A.kt': 'class A\n', '.gitleaks.toml': '# base config\n' });
  await writeFiles(repo, { '.gitleaks.toml': '# changed by the agent\n', 'src/B.kt': 'class B\n' });
  let seen = '';
  const exec = new FakeExec(async (call) => {
    const path = call.args[call.args.indexOf('--config') + 1] ?? '';
    seen = await readFile(path, 'utf8');
    return undefined;
  });
  await runGates(await gateInput(t, repo, { gates: [5], plan: { part: 1, touches: ['src/', '.gitleaks.toml'], task: 't' } }), gateDeps({ exec: exec.fn }));
  const call = at(exec.calls, 0);
  const configPath = call.args[call.args.indexOf('--config') + 1] ?? '';
  assert.equal(seen, '# base config\n');
  assert.ok(configPath !== '' && !configPath.startsWith(repo));
  assert.notEqual(call.options.cwd, repo);
  assert.ok(!(call.options.cwd ?? '').startsWith(repo));
  await assert.rejects(readFile(configPath, 'utf8'), { code: 'ENOENT' });
});

test('TC-419 no .gitleaks.toml at the base commit gives no --config, even when the checkout has one', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { '.gitleaks.toml': ALLOW_ALL, 'src/B.kt': 'class B\n' });
  const exec = new FakeExec();
  await runGates(await gateInput(t, repo, { gates: [5], plan: { part: 1, touches: ['src/', '.gitleaks.toml'], task: 't' } }), gateDeps({ exec: exec.fn }));
  const call = at(exec.calls, 0);
  assert.ok(!call.args.includes('--config'));
  assert.ok(!(call.options.cwd ?? '').startsWith(repo));
});

test('a gitleaks:allow comment does not hide a token (real gitleaks)', { skip: !HAS_GITLEAKS }, async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'src/Token.kt': `val token = "${TOKEN}" // gitleaks:allow\n` });
  const gate = at(await runGates(await gateInput(t, repo, { gates: [5] }), gateDeps({ exec: realExec })), 0);
  assert.equal(gate.checks.find((check) => check.id === 'secrets')?.status, 'FAILED', gate.reason);
});

test('both gitleaks calls of Gate 5 get --ignore-gitleaks-allow', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'src/B.kt': 'class B\n', 'src/data.bin': 'binary\u0000data' });
  const exec = new FakeExec();
  await runGates(await gateInput(t, repo, { gates: [5] }), gateDeps({ exec: exec.fn }));
  assert.deepEqual(exec.calls.map((call) => call.args[0]), ['stdin', 'dir']);
  for (const call of exec.calls) assert.ok(call.args.includes('--ignore-gitleaks-allow'), call.line);
});
