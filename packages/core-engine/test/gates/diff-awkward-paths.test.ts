import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { runGit } from '@railhand/core-testkit';
import { collectDiff, parseDiff } from '../../src/gates/diff.ts';
import { quotePath, readPathToken } from '../../src/gates/diff-paths.ts';
import { runGates } from '../../src/gates/runner.ts';
import { at, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

const AWKWARD = ['.github/workflows/c"i.yml', 'src/with space.kt', 'src/tab\there.kt', 'src/unié中.kt', 'src/back\\slash.kt'];

async function branch(dir: string): Promise<void> {
  await runGit(['checkout', '-b', 'feature'], { cwd: dir });
}

async function write(dir: string, path: string, content: string): Promise<void> {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), content);
}

test('collectDiff reads paths with quotes, spaces, tabs, unicode and backslashes (untracked and tracked)', { skip: process.platform === 'win32' }, async (t) => {
  const repo = await makeRepo(t);
  await branch(repo);
  for (const path of AWKWARD) await write(repo, path, 'one\ntwo\n');
  const untracked = await collectDiff(repo, 'main');
  assert.deepEqual(untracked.files.map((file) => file.path).sort(), [...AWKWARD].sort());
  assert.ok(untracked.files.every((file) => file.status === 'added' && file.addedCount === 2));
  await runGit(['add', '-A'], { cwd: repo });
  const staged = await collectDiff(repo, 'main');
  assert.deepEqual(staged.files.map((file) => file.path).sort(), [...AWKWARD].sort());
  assert.ok(staged.files.every((file) => file.status === 'added' && file.addedCount === 2));
});

test('collectDiff keeps old and new path of a rename with awkward names', { skip: process.platform === 'win32' }, async (t) => {
  const repo = await makeRepo(t, { 'src/old name.kt': 'class Old\nline2\nline3\nline4\n', 'src/q"uote.kt': 'class Q\nline2\nline3\nline4\n' });
  await branch(repo);
  await rename(join(repo, 'src/old name.kt'), join(repo, 'src/new name.kt'));
  await rename(join(repo, 'src/q"uote.kt'), join(repo, 'src/moved "q".kt'));
  await runGit(['add', '-A'], { cwd: repo });
  const diff = await collectDiff(repo, 'main');
  const renamed = diff.files.map((file) => [file.status, file.oldPath, file.path]).sort();
  assert.deepEqual(renamed, [
    ['renamed', 'src/old name.kt', 'src/new name.kt'],
    ['renamed', 'src/q"uote.kt', 'src/moved "q".kt'],
  ]);
});

test('a modified and a deleted file with a quote in the name', { skip: process.platform === 'win32' }, async (t) => {
  const repo = await makeRepo(t, { 'a"b.kt': 'x\n', 'c"d.kt': 'y\n' });
  await branch(repo);
  await writeFile(join(repo, 'a"b.kt'), 'x\nmore\n');
  await rm(join(repo, 'c"d.kt'));
  const diff = await collectDiff(repo, 'main');
  assert.deepEqual(diff.files.map((file) => [file.path, file.status]).sort(), [['a"b.kt', 'modified'], ['c"d.kt', 'deleted']]);
  assert.equal(at(diff.files.filter((file) => file.path === 'a"b.kt'), 0).addedCount, 1);
});

test('Gate 5 fails for a workflow file with a quote in the name', { skip: process.platform === 'win32' }, async (t) => {
  const repo = await makeRepo(t);
  await branch(repo);
  await writeFiles(repo, { '.github/workflows/c"i.yml': 'on: push\n' });
  await runGit(['add', '-A'], { cwd: repo });
  const input = await gateInput(t, repo, { gates: [5], plan: { part: 1, touches: ['.github/', 'src/'], task: 't' } });
  const gate = at(await runGates(input, gateDeps()), 0);
  assert.ok(gate.violations?.some((violation) => violation.rule === 'protected-path' && violation.path === '.github/workflows/c"i.yml'), JSON.stringify(gate.violations));
  assert.equal(gate.checks.find((check) => check.id === 'protected-paths')?.status, 'FAILED');
});

test('a header the parser cannot read is an error, not a pass', () => {
  assert.throws(() => parseDiff('diff --git "a/unterminated b/x\n+++ b/x\n'), /diff header/u);
});

test('parseDiff reads a C-quoted header with an octal escape and a rename with spaces', () => {
  const text = ['diff --git "a/caf\\303\\251 \\"x\\".kt" "b/caf\\303\\251 \\"x\\".kt"', 'new file mode 100644', '--- /dev/null', '+++ "b/caf\\303\\251 \\"x\\".kt"', '@@ -0,0 +1 @@', '+a', ''].join('\n');
  const [file] = parseDiff(text);
  assert.equal(file?.path, 'café "x".kt');
  const spaced = ['diff --git a/a b.txt b/a b.txt', 'new file mode 100644', '--- /dev/null', '+++ b/a b.txt\t', '@@ -0,0 +1 @@', '+a', ''].join('\n');
  assert.equal(parseDiff(spaced)[0]?.path, 'a b.txt');
});

test('quotePath leaves a plain path alone and quotes a quote, a backslash and control characters like git', () => {
  assert.equal(quotePath('src/plain é.kt'), 'src/plain é.kt');
  assert.equal(quotePath('a"b'), '"a\\"b"');
  assert.equal(quotePath('a\\b'), '"a\\\\b"');
  assert.equal(quotePath('a\tb'), '"a\\tb"');
  assert.equal(quotePath('a\u0001b'), '"a\\001b"');
  assert.equal(quotePath('a\u007fb'), '"a\\177b"');
  assert.equal(readPathToken(quotePath('a\u0001b\u007f"c')), 'a\u0001b\u007f"c');
});
