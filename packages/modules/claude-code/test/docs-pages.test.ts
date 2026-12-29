import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The user pages of the module must agree with the code. The code itself is tested in runner.test.ts and server-down.test.ts.

const docs = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs');

function page(name: string): Promise<string> {
  return readFile(join(docs, name), 'utf8');
}

test('TC-1343 the pages say that authEnv can be left out only when every role runs on the local model', async () => {
  for (const name of ['configuration.md', 'overview.md']) {
    const text = await page(name);
    assert.doesNotMatch(text, /`localModel` is set, `authEnv` is not needed|With it, `claudeCode\.authEnv` is not needed/, name);
    assert.match(text, /`localModel\.roles`[^.]*`(claudeCode\.)?authEnv`/, name);
  }
});

test('TC-1341 the troubleshooting page says that a stopped server is transient', async () => {
  const text = await page('troubleshooting.md');
  assert.doesNotMatch(text, /the kind is not `transient`/);
  assert.match(text, /\| Local server is stopped or restarts \|[^\n]*`railhand resume <key>`/);
});
