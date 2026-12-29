import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The command `best-practices update` has a fixed size limit for a library file. The test in
// test/commands/best-practices.test.ts checks the code. This test checks that the pages say the same.

const packages = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function page(path: string): Promise<string> {
  return readFile(join(packages, path), 'utf8');
}

test('TC-540 the pages say that best-practices update has a fixed limit of 20 KB for a file', async () => {
  const module = await page('modules/best-practices-library/docs/how-it-works.md');
  const core = await page('core-engine/README.md');
  for (const text of [module, core]) {
    assert.match(text, /`best-practices update` checks each new file against a fixed limit of 20 KB \(AC-2102\.1\)/);
    assert.match(text, /`knowledge\.maxFileKb` does not change/);
  }
  assert.doesNotMatch(module, /checks the size of a new file against `knowledge\.maxFileKb`/);
  assert.doesNotMatch(core, /\(20 KB or 40 KB\) need a decision/);
});
