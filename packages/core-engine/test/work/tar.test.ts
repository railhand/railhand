import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import { readTar, TAR_END, tarHeader, tarPadding } from '../../src/work/tar.ts';
import type { TarEntry } from '../../src/work/tar.ts';

const TIME = Date.parse('2026-10-28T10:00:00.000Z');

const ENTRIES: TarEntry[] = [
  { path: `logs/agents/${'very-long-unit-name-'.repeat(7)}/result.json`, mtimeMs: TIME, data: Buffer.from('{}') },
  { path: 'spec/Übersicht-обзор.md', mtimeMs: TIME + 1000, data: Buffer.from('# Ü\n') },
  { path: 'empty.txt', mtimeMs: TIME + 2000, data: Buffer.alloc(0) },
  { path: 'attachments/big.bin', mtimeMs: TIME + 3000, data: randomBytes(1_000_000) },
];

function tarOf(entries: readonly TarEntry[]): Buffer {
  return Buffer.concat([...entries.flatMap((entry) => [tarHeader(entry.path, entry.data.length, entry.mtimeMs), entry.data, tarPadding(entry.data.length)]), TAR_END]);
}

test('TC-849 a long path, a non-ASCII name, an empty file and a 1 MB file are read back with equal paths, bytes and times', () => {
  const tar = tarOf(ENTRIES);
  assert.equal(tar.length % 512, 0);
  const read = readTar(tar);
  assert.deepEqual(read.map((entry) => [entry.path, entry.mtimeMs]), ENTRIES.map((entry) => [entry.path, entry.mtimeMs]));
  for (const [index, entry] of read.entries()) assert.ok(entry.data.equals(ENTRIES[index]?.data ?? Buffer.from('?')), entry.path);
});

test('TC-849 a time keeps whole seconds only', () => {
  const [entry] = readTar(tarOf([{ path: 'a', mtimeMs: TIME + 999, data: Buffer.from('a') }]));
  assert.equal(entry?.mtimeMs, TIME);
});

test('TC-849 the system tar reads the files', { skip: spawnSync('tar', ['--version']).status === 0 ? false : 'no tar program' }, async (t) => {
  const dir = await tempDir(t);
  const entries = ENTRIES.filter((entry) => !entry.path.includes('Ü'));
  await writeFile(join(dir, 'story.tar'), tarOf(entries));
  const run = spawnSync('tar', ['-xf', 'story.tar'], { cwd: dir });
  assert.equal(run.status, 0, run.stderr.toString());
  for (const entry of entries) assert.ok((await readFile(join(dir, entry.path))).equals(entry.data), entry.path);
});

test('TC-849 a damaged archive is an error', () => {
  const tar = tarOf([{ path: 'a', mtimeMs: TIME, data: Buffer.alloc(600, 1) }]);
  assert.throws(() => readTar(tar.subarray(0, 700)), /ends too early/);
  const changed = Buffer.from(tar);
  changed[0] = 0x62;
  assert.throws(() => readTar(changed), /checksum/);
});
