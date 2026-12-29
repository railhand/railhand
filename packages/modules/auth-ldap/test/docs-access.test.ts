import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ALICE, sampleDirectory } from './fake-ldap.ts';
import { form, setup } from './helpers.ts';

// The pages of the module say who can sign in and how to install it. These tests compare that with the code.

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');

function page(path: string): Promise<string> {
  return readFile(join(packageDir, path), 'utf8');
}

test('TC-1912 a groupFilter with a placeholder and no allowedGroups lets a user without any group sign in', async () => {
  const directory = sampleDirectory();
  const { provider } = await setup({ groupFilter: '(member={dn})', allowedGroups: [] }, directory);
  directory.groups.length = 0;
  const user = await provider.complete(form(ALICE.uid, ALICE.password), {});
  assert.deepEqual(user.groups, []);
});

test('TC-1912 the pages say that only allowedGroups or a groupFilter without placeholder limits the access', async () => {
  const warning = /> \[!WARNING\]\n([\s\S]*?)\n\n/.exec(await page('docs/overview.md'))?.[1] ?? '';
  for (const text of [warning, await page('README.md')]) {
    assert.match(text, /Only `(ldap\.)?allowedGroups`[^.]*or a `(ldap\.)?groupFilter` without a placeholder[^.]*limits? the access/);
  }
  assert.doesNotMatch(warning, /Without `ldap\.groupFilter` or `ldap\.allowedGroups`/);
});

test('TC-2310 the pages say that version 0.1.0 cannot be installed with plugin add', async () => {
  const pages = ['docs/overview.md', 'docs/troubleshooting.md', 'README.md', '../../../README.md'];
  for (const path of pages) {
    const text = await page(path);
    assert.match(text, /`0\.1\.0`[^.]*cannot be installed with `(railhand )?plugin add`/, path);
    assert.doesNotMatch(text, /Before the first npm release|before the core packages are published/i, path);
  }
});
