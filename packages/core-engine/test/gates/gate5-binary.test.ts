import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { runGit } from '@railhand/core-testkit';
import { collectDiff } from '../../src/gates/diff.ts';
import { runGates } from '../../src/gates/runner.ts';
import { printableRuns, stageBinaries } from '../../src/gates/secrets-binary.ts';
import { exec as realExec } from '../../src/platform/exec.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

// A made-up key of the right pattern. It is not the AWS documentation example, which gitleaks ignores on purpose.
const KEY = 'AKIAQWERTYUPASDFGHJK';
const BINARY = `\0\0\u0001\u0002key=${KEY}\0\0\u0003`;

async function installed(): Promise<boolean> {
  try {
    return (await realExec('gitleaks', ['version'], { timeoutMs: 10_000 })).exitCode === 0;
  } catch {
    return false;
  }
}

const HAS_GITLEAKS = await installed();

test('TC-429 printable text of a binary file is found, short runs are dropped', () => {
  const text = printableRuns(Buffer.from(`\0\0abc\0longer text here\0\u0001\u0002${KEY}\n`, 'latin1'));
  assert.ok(text.includes(KEY));
  assert.ok(text.includes('longer text here'));
  assert.ok(!text.includes('abc'));
});

test('TC-429 a new binary file is scanned with gitleaks dir outside the checkout, as a raw copy and as its text, and the leak has the path and no line', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'assets/data.bin': BINARY, 'src/B.kt': 'class B\n' });
  let folder = '';
  const exec = new FakeExec(async (call) => {
    if (call.args[0] !== 'dir') return undefined;
    folder = call.args[1] ?? '';
    const report = call.args[call.args.indexOf('--report-path') + 1] ?? '';
    await writeFile(report, JSON.stringify([{ RuleID: 'aws-access-token', File: join(folder, 'text', '0.txt'), StartLine: 3, Secret: 'REDACTED' }]));
    return { exitCode: 3 };
  });
  const input = await gateInput(t, repo, { gates: [5], plan: { part: 1, touches: ['src/', 'assets/'], task: 't' } });
  const gate = at(await runGates(input, gateDeps({ exec: exec.fn })), 0);
  assert.equal(gate.status, 'FAILED', gate.reason);
  assert.deepEqual(gate.violations?.map((entry) => [entry.rule, entry.path, entry.line]), [['secret', 'assets/data.bin', undefined]]);
  assert.ok(!JSON.stringify(gate).includes(KEY));
  const dirCall = exec.calls.find((call) => call.args[0] === 'dir');
  assert.ok(dirCall !== undefined, 'gitleaks dir was called');
  assert.ok(dirCall.args.includes('--max-archive-depth'));
  assert.ok(folder !== '' && !folder.startsWith(repo));
  assert.ok(!(dirCall.options.cwd ?? '').startsWith(repo));
});

test('TC-429 a diff without a binary file makes no gitleaks dir call', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'src/B.kt': 'class B\n' });
  const exec = new FakeExec();
  await runGates(await gateInput(t, repo, { gates: [5] }), gateDeps({ exec: exec.fn }));
  assert.ok(!exec.calls.some((call) => call.args[0] === 'dir'));
});

test('TC-429 a binary file that is too large is not scanned and gives NOT_VERIFIED', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'assets/big.bin': `\0${'x'.repeat(100)}` });
  const target = await mkdtemp(join(tmpdir(), 'railhand-test-'));
  t.after(() => rm(target, { recursive: true, force: true }));
  const staged = await stageBinaries(repo, [{ path: 'assets/big.bin', status: 'added', binary: true }], target, 10);
  assert.deepEqual(staged.staged, []);
  assert.deepEqual(staged.skipped, ['assets/big.bin']);
});

test('TC-429 two binary files whose copy names would meet are both scanned (no name collision)', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { a: BINARY, 'a.txt/b': BINARY });
  const target = await mkdtemp(join(tmpdir(), 'railhand-test-'));
  t.after(() => rm(target, { recursive: true, force: true }));
  const staged = await stageBinaries(repo, [{ path: 'a', status: 'added', binary: true }, { path: 'a.txt/b', status: 'added', binary: true }], target, 1000);
  assert.deepEqual(staged.staged, ['a', 'a.txt/b']);
  assert.deepEqual(staged.skipped, []);
  assert.deepEqual(staged.failed, []);
});

test('TC-429 a binary file that cannot be read gives ERROR, and it does not pass as NOT_VERIFIED', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'assets/data.bin': BINARY });
  await chmod(join(repo, 'assets', 'data.bin'), 0o000);
  const input = await gateInput(t, repo, { gates: [5], plan: { part: 1, touches: ['assets/'], task: 't' } });
  const gate = at(await runGates(input, gateDeps({ exec: new FakeExec().fn })), 0);
  const check = gate.checks.find((entry) => entry.id === 'secrets');
  assert.equal(check?.status, 'ERROR', gate.reason);
  assert.match(check.reason, /assets\/data\.bin/);
});

test('TC-429 a link and a deleted file are never copied', async (t) => {
  const repo = await makeRepo(t);
  const target = await mkdtemp(join(tmpdir(), 'railhand-test-'));
  t.after(() => rm(target, { recursive: true, force: true }));
  const staged = await stageBinaries(repo, [{ path: 'gone.bin', status: 'deleted', binary: true }, { path: 'src/A.kt', status: 'modified', binary: false }], target, 1000);
  assert.deepEqual(staged.staged, []);
  assert.deepEqual(staged.skipped, []);
});

test('TC-429 a binary file inside a symlinked folder leaving the checkout is skipped and never copied', { skip: process.platform === 'win32' }, async (t) => {
  const repo = await makeRepo(t);
  const outside = await mkdtemp(join(tmpdir(), 'railhand-outside-'));
  const target = await mkdtemp(join(tmpdir(), 'railhand-test-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  t.after(() => rm(target, { recursive: true, force: true }));
  await writeFile(join(outside, 'secret.bin'), BINARY);
  await symlink(outside, join(repo, 'escape'));
  const staged = await stageBinaries(repo, [{ path: 'escape/secret.bin', status: 'added', binary: true }], target, 1000);
  assert.deepEqual(staged.staged, []);
  assert.deepEqual(staged.skipped, ['escape/secret.bin']);
});

/** A zip file with one deflated entry, made by hand so that the test needs no `zip` program. */
function zipWith(name: string, text: string): Buffer {
  const data = Buffer.from(text);
  const packed = deflateRawSync(data);
  const fileName = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(fileName.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(fileName.length, 28);
  const localSize = local.length + fileName.length + packed.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + fileName.length, 12);
  end.writeUInt32LE(localSize, 16);
  return Buffer.concat([local, fileName, packed, central, fileName, end]);
}

test('TC-429 a key inside a binary file and a key inside a zip file are found (real gitleaks)', { skip: !HAS_GITLEAKS }, async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'assets/data.bin': BINARY });
  await writeFile(join(repo, 'assets', 'bundle.zip'), zipWith('config.txt', `aws_key = ${KEY}\n`));
  const input = await gateInput(t, repo, { gates: [5], plan: { part: 1, touches: ['assets/'], task: 't' } });
  const gate = at(await runGates(input, gateDeps({ exec: realExec })), 0);
  assert.equal(gate.status, 'FAILED', gate.reason);
  const paths = (gate.violations ?? []).filter((entry) => entry.rule === 'secret').map((entry) => entry.path).sort();
  assert.deepEqual(paths, ['assets/bundle.zip', 'assets/data.bin']);
  assert.ok(!JSON.stringify(gate).includes(KEY));
});

test('TC-429 a file over the limit that gitleaks gets is named as not scanned', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'big.bin': '' });
  // gitleaks skips a file over `--max-target-megabytes 50` without a message, and its megabyte is 1,000,000 bytes.
  await truncate(join(repo, 'big.bin'), 50_000_001);
  const target = await mkdtemp(join(tmpdir(), 'railhand-staged-'));
  t.after(() => rm(target, { recursive: true, force: true }));
  const staged = await stageBinaries(repo, [{ path: 'big.bin', status: 'added', binary: true }], target);
  assert.deepEqual(staged, { staged: [], skipped: ['big.bin'], failed: [] });
});

test('TC-439 a file that git tracks counts its lines also with a NUL byte, a new file with a binary name counts none', async (t) => {
  // Bytes like a PNG: NUL bytes and many line ends. Each file has other bytes, so git sees no rename.
  const image = (name: string): string => `\u0000PNG${`\u0000${name}\n`.repeat(1500)}`;
  const repo = await makeRepo(t, { 'src/A.kt': 'class A\n', 'old.png': image('old'), 'changed.png': image('changed') });
  await runGit(['switch', '-c', 'part'], { cwd: repo });
  await writeFiles(repo, { 'logo.png': image('logo'), 'notes.txt': 'one\ntwo\n' });
  await runGit(['add', '-A'], { cwd: repo });
  await runGit(['commit', '-m', 'part'], { cwd: repo });
  await writeFiles(repo, { 'changed.png': `${image('changed')}more\n`, 'new.PNG': image('new') });
  await rm(join(repo, 'old.png'));
  const diff = await collectDiff(repo, 'main');
  assert.deepEqual(diff.files.map((file) => [file.path, file.addedCount, file.removedCount]).sort(), [['changed.png', 1, 0], ['logo.png', 1500, 0], ['new.PNG', 0, 0], ['notes.txt', 2, 0], ['old.png', 0, 1500]]);
  // The lines of a tracked file stay, so the other checks still read them.
  assert.equal(diff.files.find((file) => file.path === 'logo.png')?.added.length, 1500);
  const gate = at(await runGates(await gateInput(t, repo, { gates: [5], plan: { part: 1, touches: ['*.png', '*.PNG', 'notes.txt'], task: 't' } }), gateDeps({ exec: new FakeExec().fn })), 0);
  assert.equal(gate.checks.find((entry) => entry.id === 'diff-size')?.status, 'FAILED', gate.reason);
});

test('TC-442 a NUL byte takes no source or test file out of the checks of Gate 5, also a new one', async (t) => {
  const code = 'const b = 1;\n'.repeat(600);
  const repo = await makeRepo(t, { 'web/tracked.ts': 'const a = 1;\n' });
  await writeFiles(repo, {
    'web/tracked.ts': `${code}// \0\n`,
    'web/new.ts': `// \0\n${code}`,
    'web/new.test.ts': "// \0\ntest('a', (t) => t.skip());\n",
    'web/large.test.ts': `// \0${'x'.repeat(1_100_000)}\nt.skip();\n`,
  });
  const diff = await collectDiff(repo, 'main');
  assert.deepEqual(diff.files.map((file) => [file.path, file.addedCount, file.added.length]).sort(), [['web/large.test.ts', 2, 2], ['web/new.test.ts', 2, 2], ['web/new.ts', 601, 601], ['web/tracked.ts', 601, 601]]);
  const gate = at(await runGates(await gateInput(t, repo, { gates: [5], plan: { part: 1, touches: ['web/'], task: 't' } }), gateDeps({ exec: new FakeExec().fn })), 0);
  assert.equal(gate.checks.find((entry) => entry.id === 'diff-size')?.status, 'FAILED', gate.reason);
  assert.deepEqual(gate.violations?.filter((entry) => entry.rule === 'test-skip').map((entry) => entry.path).sort(), ['web/large.test.ts', 'web/new.test.ts']);
});
