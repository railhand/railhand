import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import { atomicWrite, normalizeNewlines, readText } from '../../src/platform/files.ts';
import { expandPath } from '../../src/platform/paths.ts';

function busy(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code });
}

test('TC-817 atomicWrite retries rename on win32 after EBUSY and then succeeds', async (t) => {
  const dir = await tempDir(t);
  const target = join(dir, 'state.json');
  const waits: number[] = [];
  let calls = 0;
  await atomicWrite(target, 'a\r\nb', {
    platform: 'win32',
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    rename: async (from, to) => {
      calls += 1;
      if (calls <= 2) throw busy('EBUSY');
      await rename(from, to);
    },
  });
  assert.equal(calls, 3);
  assert.deepEqual(waits, [50, 100]);
  assert.equal(await readFile(target, 'utf8'), 'a\nb');
  assert.deepEqual(await readdir(dir), ['state.json']);
});

test('TC-817 atomicWrite gives up after 5 retries, removes the temp file and keeps the old content', async (t) => {
  const dir = await tempDir(t);
  const target = join(dir, 'x.txt');
  await writeFile(target, 'old');
  const waits: number[] = [];
  await assert.rejects(
    atomicWrite(target, 'new', {
      platform: 'win32',
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
      rename: () => Promise.reject(busy('EPERM')),
    }),
    { code: 'EPERM' },
  );
  assert.deepEqual(waits, [50, 100, 200, 400, 800]);
  assert.equal(await readFile(target, 'utf8'), 'old');
  assert.deepEqual(await readdir(dir), ['x.txt']);
});

test('TC-817 atomicWrite does not retry on other systems or for other error codes', async (t) => {
  const dir = await tempDir(t);
  let calls = 0;
  const failing = (code: string) => () => {
    calls += 1;
    return Promise.reject(busy(code));
  };
  await assert.rejects(atomicWrite(join(dir, 'a'), 'x', { platform: 'linux', rename: failing('EBUSY') }), { code: 'EBUSY' });
  await assert.rejects(atomicWrite(join(dir, 'b'), 'x', { platform: 'win32', rename: failing('ENOENT') }), { code: 'ENOENT' });
  assert.equal(calls, 2);
});

test('TC-817 atomicWrite creates the folder and replaces an existing file', async (t) => {
  const dir = await tempDir(t);
  const target = join(dir, 'deep', 'er', 'f.txt');
  await atomicWrite(target, 'one');
  await atomicWrite(target, 'two');
  assert.equal(await readFile(target, 'utf8'), 'two');
});

test('atomicWrite writes bytes as they are and keeps no temp file', async (t) => {
  const dir = await tempDir(t);
  const target = join(dir, 'blob.bin');
  const bytes = new Uint8Array([0, 13, 10, 255, 13, 200]);
  await atomicWrite(target, bytes);
  assert.deepEqual(new Uint8Array(await readFile(target)), bytes);
  assert.deepEqual(await readdir(dir), ['blob.bin']);
});

test('atomicWrite sets the file mode of a new file', { skip: process.platform === 'win32' }, async (t) => {
  const dir = await tempDir(t);
  const target = join(dir, 'token.json');
  await atomicWrite(target, '{}', { mode: 0o600 });
  assert.equal((await stat(target)).mode & 0o777, 0o600);
});

test('TC-818 files are read with LF and CRLF and written with LF', async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, 'crlf.txt');
  await writeFile(file, '\uFEFFline one\r\nline two\r\n\r\nlast');
  assert.equal(await readText(file), 'line one\nline two\n\nlast');
  assert.equal(normalizeNewlines('a\r\nb\rc'), 'a\nb\nc');
  assert.deepEqual(await readText(join(dir, 'missing.txt')).catch(() => 'none'), 'none');
});

test('TC-818 expandPath turns ~ into the home folder and / into the separator of the system', () => {
  assert.equal(expandPath('~/x/y', { platform: 'win32', home: 'C:\\Users\\j' }), 'C:\\Users\\j\\x\\y');
  assert.equal(expandPath('~', { platform: 'win32', home: 'C:\\Users\\j' }), 'C:\\Users\\j');
  assert.equal(expandPath('D:/work/a', { platform: 'win32', home: 'C:\\Users\\j' }), 'D:\\work\\a');
  assert.equal(expandPath('~/x/y', { platform: 'linux', home: '/home/j' }), '/home/j/x/y');
  assert.equal(expandPath('/abs/path', { platform: 'darwin', home: '/Users/j' }), '/abs/path');
  assert.equal(expandPath('~other/x', { platform: 'linux', home: '/home/j' }), '~other/x');
});
