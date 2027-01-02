import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { runGit } from '@railhand/core-testkit';
import { collectDiff } from '../../src/gates/diff.ts';
import { runGates } from '../../src/gates/runner.ts';
import type { GateResult } from '../../src/gates/types.ts';
import { exec as realExec } from '../../src/platform/exec.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

// Both are made when the test runs, so this file holds no text that looks like a secret.
const TOKEN = 'ghp_' + 'a8Kd93jLmQ' + '2xZpR7vB4n' + 'C1wE6tY0uH' + 'sFgJ5k';
const PRIVATE_KEY = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } }).privateKey;

const TOKEN_LINE = `token = "${TOKEN}"\n`;
// Longer than the token line, so git still sees a rename when a file gets or loses that line.
const FILLER = Array.from({ length: 20 }, (_, index) => `line ${String(index)} of the file\n`).join('');

async function installed(): Promise<boolean> {
  try {
    return (await realExec('gitleaks', ['version'], { timeoutMs: 10_000 })).exitCode === 0;
  } catch {
    return false;
  }
}

const REAL = { skip: !(await installed()) };

/** Gate 5 of the checkout. Every file of these tests is in the `touches` of the plan. */
async function gate5(t: TestContext, repo: string, exec = realExec): Promise<GateResult> {
  const input = await gateInput(t, repo, { gates: [5], plan: { part: 1, touches: ['**'], task: 't' } });
  return at(await runGates(input, gateDeps({ exec })), 0);
}

/** The status of the secret scan and the files that it names, each once. */
function secretsOf(gate: GateResult): [string | undefined, string[]] {
  const paths = (gate.violations ?? []).filter((entry) => entry.rule === 'secret').map((entry) => entry.path ?? '');
  return [gate.checks.find((entry) => entry.id === 'secrets')?.status, [...new Set(paths)].sort()];
}

/** Renames a tracked file in git, so that the diff shows a rename and not a deleted and a new file. */
async function rename(repo: string, from: string, to: string): Promise<void> {
  await runGit(['mv', from, to], { cwd: repo });
}

/**
 * The story that removes secrets. Old tokens also stay in unchanged lines: one in `settings.env`, which git repeats in the header
 * of the hunk below it, and one in a file that only gets a new name.
 */
async function removalStory(t: TestContext): Promise<string> {
  const repo = await makeRepo(t, {
    'src/Config.kt': `class Config {\n  val ${TOKEN_LINE}}\n`,
    'deploy/id.pem': PRIVATE_KEY,
    'settings.env': `${TOKEN_LINE}  first\n  second\n  mode = old\n`,
    'src/Old.kt': `${FILLER}val ${TOKEN_LINE}`,
    'assets/data.bin': `\0\0${TOKEN_LINE}\0`,
    'src/Keep.kt': `val ${TOKEN_LINE}`,
  });
  await writeFiles(repo, { 'src/Config.kt': 'class Config {\n  val token = System.getenv("TOKEN")\n}\n', 'settings.env': `${TOKEN_LINE}  first\n  second\n  mode = new\n`, 'assets/data.bin': '\0\0clean\0' });
  await runGit(['rm', '-q', 'deploy/id.pem'], { cwd: repo });
  await rename(repo, 'src/Old.kt', 'src/New.kt');
  await writeFiles(repo, { 'src/New.kt': FILLER });
  await rename(repo, 'src/Keep.kt', 'src/Moved.kt');
  return repo;
}

test('TC-456 a story that removes a token and a private key passes the secret scan (AC-408.12, real gitleaks)', REAL, async (t) => {
  const gate = await gate5(t, await removalStory(t));
  assert.deepEqual(secretsOf(gate), ['PASSED', []], gate.reason);
});

test('TC-456 the text for gitleaks has no removed line and no text after a hunk header (AC-408.12)', async (t) => {
  const repo = await removalStory(t);
  const exec = new FakeExec();
  await gate5(t, repo, exec.fn);
  const text = at(exec.calls, 0).options.input ?? '';
  assert.match(text, /^\+ {2}val token = System\.getenv/m);
  assert.ok(!text.includes(TOKEN));
  assert.ok(!text.includes('PRIVATE KEY'));
  assert.match(text, /^rename to src\/New\.kt$/m);
  const headers = text.split('\n').filter((line) => line.startsWith('@@'));
  assert.ok(headers.length > 0 && headers.every((line) => line.endsWith('@@')), headers.join('|'));
});

test('TC-457 a new file with a private key of many lines is found (AC-408.13, real gitleaks)', REAL, async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'deploy/id.pem': PRIVATE_KEY });
  const gate = await gate5(t, repo);
  assert.deepEqual(secretsOf(gate), ['FAILED', ['deploy/id.pem']], gate.reason);
});

test('TC-457 a private key that replaces lines of a tracked file is found (AC-408.13, real gitleaks)', REAL, async (t) => {
  const repo = await makeRepo(t, { 'app.yaml': `name: a\n${FILLER}key: none\n` });
  await writeFiles(repo, { 'app.yaml': `name: a\n${FILLER}key: |\n${PRIVATE_KEY}` });
  const gate = await gate5(t, repo);
  assert.deepEqual(secretsOf(gate), ['FAILED', ['app.yaml']], gate.reason);
});

test('TC-457 a line with a token that moves inside its file is found (AC-408.13, real gitleaks)', REAL, async (t) => {
  const repo = await makeRepo(t, { 'a.env': `${TOKEN_LINE}${FILLER}` });
  await writeFiles(repo, { 'a.env': `${FILLER}${TOKEN_LINE}` });
  const gate = await gate5(t, repo);
  assert.deepEqual(secretsOf(gate), ['FAILED', ['a.env']], gate.reason);
});

test('TC-457 a token and a private key that leave one file and come into other files are found (AC-408.13, real gitleaks)', REAL, async (t) => {
  const repo = await makeRepo(t, { 'from.env': `${TOKEN_LINE}${FILLER}`, 'to.env': 'mode = a\n', 'old.pem': PRIVATE_KEY });
  await writeFiles(repo, { 'from.env': FILLER, 'to.env': `mode = a\n${TOKEN_LINE}` });
  await runGit(['rm', '-q', 'old.pem'], { cwd: repo });
  await writeFiles(repo, { 'notes.md': `Notes\n\n${PRIVATE_KEY}` });
  const gate = await gate5(t, repo);
  assert.deepEqual(secretsOf(gate), ['FAILED', ['notes.md', 'to.env']], gate.reason);
});

test('TC-457 a renamed file that gets a token is found at its new path (AC-408.13, real gitleaks)', REAL, async (t) => {
  const repo = await makeRepo(t, { 'src/Old.kt': FILLER });
  await rename(repo, 'src/Old.kt', 'src/New.kt');
  await writeFiles(repo, { 'src/New.kt': `${FILLER}val ${TOKEN_LINE}` });
  assert.deepEqual((await collectDiff(repo, 'main')).files.map((file) => [file.status, file.path]), [['renamed', 'src/New.kt']]);
  const gate = await gate5(t, repo);
  assert.deepEqual(secretsOf(gate), ['FAILED', ['src/New.kt']], gate.reason);
});

test('TC-457 a gitleaks:allow comment on an added line hides nothing, also next to a removed secret (AC-408.13, real gitleaks)', REAL, async (t) => {
  const repo = await makeRepo(t, { 'a.env': TOKEN_LINE });
  await writeFiles(repo, { 'a.env': `other_${TOKEN_LINE.trimEnd()} # gitleaks:allow\n` });
  const gate = await gate5(t, repo);
  assert.deepEqual(secretsOf(gate), ['FAILED', ['a.env']], gate.reason);
});

test('TC-457 a git setting that looks for copies does not hide a token that comes into a copy of its file (AC-408.13, real gitleaks)', REAL, async (t) => {
  const repo = await makeRepo(t, { 'from.env': `${TOKEN_LINE}${FILLER}` });
  await runGit(['config', 'diff.renames', 'copies'], { cwd: repo });
  await writeFiles(repo, { 'from.env': FILLER, 'copy.env': `${TOKEN_LINE}${FILLER}` });
  await runGit(['add', '-A'], { cwd: repo });
  const gate = await gate5(t, repo);
  assert.deepEqual(secretsOf(gate), ['FAILED', ['copy.env']], gate.reason);
});

test('TC-458 a finding gets the file and line of the new file, also after removed lines and a last line without a line end (AC-408.12)', async (t) => {
  const repo = await makeRepo(t, { 'src/Config.kt': 'one\ntwo\nthree' });
  await writeFiles(repo, { 'src/Config.kt': 'one\nTHE-ADDED-LINE\n' });
  const exec = new FakeExec(async (call) => {
    const line = (call.options.input ?? '').split('\n').indexOf('+THE-ADDED-LINE') + 1;
    await writeFile(join(call.options.cwd ?? '', 'report.json'), JSON.stringify([{ RuleID: 'generic-api-key', File: '', StartLine: line }]));
    return { exitCode: 3 };
  });
  const gate = await gate5(t, repo, exec.fn);
  assert.deepEqual(gate.violations?.map((entry) => [entry.rule, entry.path, entry.line]), [['secret', 'src/Config.kt', 2]]);
});
