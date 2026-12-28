import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { REPO_ROOT } from '../lib/cli.ts';
import { listRepoFiles } from '../lib/files.ts';

/** A text that starts the folder `/tmp` as a quoted string, the form in which code would open it. */
const FIXED_TEMP = /['"`]\/tmp\b/;

test('TC-862 no source file has a fixed temp folder, because Windows has no /tmp', async () => {
  const sources = (await listRepoFiles(REPO_ROOT)).filter((file) => /^(packages\/.+\/src|scripts(?!\/test)|e2e\/harness)\/.*\.(ts|js)$/.test(file));
  assert.ok(sources.length > 100, 'the list of source files looks wrong');
  const found: string[] = [];
  for (const file of sources) {
    if (FIXED_TEMP.test(await readFile(join(REPO_ROOT, file), 'utf8'))) found.push(file);
  }
  assert.deepEqual(found, []);
});
