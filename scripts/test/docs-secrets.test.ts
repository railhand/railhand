import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { REPO_ROOT } from '../lib/cli.ts';

// A running process keeps the environment that it had at its start. No page may say that a new value of a variable
// works without a restart.

function page(path: string): Promise<string> {
  return readFile(join(REPO_ROOT, 'packages', 'modules', path), 'utf8');
}

test('TC-2310 no module page says that a changed variable works without a restart', async () => {
  const pages = [
    'github/README.md',
    'github/docs/configuration.md',
    'github/docs/troubleshooting.md',
    'auth-ldap/docs/configuration.md',
    'auth-oidc/docs/configuration.md',
  ];
  for (const path of pages) {
    const text = await page(path);
    assert.doesNotMatch(text, /works without a restart|no restart is needed/, path);
    assert.match(text, /restart `railhand serve`/i, path);
  }
});

test('TC-1202 the advice for a rejected token names the site of apiUrl, also for GitHub Enterprise', async () => {
  const text = await page('github/docs/troubleshooting.md');
  assert.doesNotMatch(text, /belongs to `github\.com`/);
  assert.equal(text.match(/belongs to the site of `apiUrl`/g)?.length, 2);
});
