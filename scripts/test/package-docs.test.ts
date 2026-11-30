import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPackageDocs } from '../package-docs.ts';
import { APACHE_TEXT, README_OUTLINE, makeTree, pkg } from './helpers.ts';

const ROOT_PKG = pkg({ name: 'root', workspaces: ['packages/*', 'packages/modules/*'] });

test('package-docs passes when every package has the three files', async (t) => {
  const root = await makeTree(t, {
    'package.json': ROOT_PKG,
    'packages/a/package.json': pkg({ name: '@x/a' }),
    'packages/a/README.md': README_OUTLINE,
    'packages/a/AGENTS.md': '# a',
    'packages/a/LICENSE': APACHE_TEXT,
    'packages/modules/b/package.json': pkg({ name: '@x/b' }),
    'packages/modules/b/README.md': README_OUTLINE,
    'packages/modules/b/AGENTS.md': '# b',
    'packages/modules/b/LICENSE': APACHE_TEXT,
  });
  const result = await checkPackageDocs(root, {});
  assert.deepEqual(result.findings, []);
});

test('package-docs names the package with a missing file', async (t) => {
  const root = await makeTree(t, {
    'package.json': ROOT_PKG,
    'packages/a/package.json': pkg({ name: '@x/a' }),
    'packages/a/README.md': README_OUTLINE,
    'packages/a/AGENTS.md': '',
  });
  const result = await checkPackageDocs(root, {});
  assert.deepEqual(result.findings, [
    '@x/a (packages/a): AGENTS.md is empty',
    '@x/a (packages/a): LICENSE is missing',
  ]);
});

test('package-docs rejects a LICENSE that is not Apache 2.0', async (t) => {
  const root = await makeTree(t, {
    'package.json': pkg({ name: 'root', workspaces: ['packages/*'] }),
    'packages/a/package.json': pkg({ name: '@x/a' }),
    'packages/a/README.md': README_OUTLINE,
    'packages/a/AGENTS.md': '# a',
    'packages/a/LICENSE': 'MIT License',
  });
  const result = await checkPackageDocs(root, {});
  assert.deepEqual(result.findings, ['@x/a (packages/a): LICENSE is not Apache License 2.0']);
});

test('package-docs uses the folder name when package.json has no name', async (t) => {
  const root = await makeTree(t, {
    'package.json': pkg({ name: 'root', workspaces: ['packages/c'] }),
    'packages/c/package.json': pkg({}),
  });
  const result = await checkPackageDocs(root, {});
  assert.equal(result.findings.length, 3);
  assert.match(result.findings[0] ?? '', /^packages\/c \(packages\/c\): README\.md is missing/);
});

test('package-docs works without workspaces', async (t) => {
  const root = await makeTree(t, { 'package.json': pkg({ name: 'root' }) });
  const result = await checkPackageDocs(root, {});
  assert.deepEqual(result.findings, []);
});

const PKG_FILES = {
  'package.json': pkg({ name: 'root', workspaces: ['packages/*'] }),
  'packages/a/package.json': pkg({ name: '@x/a' }),
  'packages/a/AGENTS.md': '# a',
  'packages/a/LICENSE': APACHE_TEXT,
};

test('package-docs names the missing README section', async (t) => {
  const readme = README_OUTLINE.replace('## Install\n', '');
  const root = await makeTree(t, { ...PKG_FILES, 'packages/a/README.md': readme });
  const result = await checkPackageDocs(root, {});
  assert.deepEqual(result.findings, ['@x/a (packages/a): README.md misses the section "Install"']);
});

test('package-docs names the README section that is out of order', async (t) => {
  const readme = README_OUTLINE.replace('## Install\n', '').replace('## Why this package exists\n', '## Install\n## Why this package exists\n');
  const root = await makeTree(t, { ...PKG_FILES, 'packages/a/README.md': readme });
  const result = await checkPackageDocs(root, {});
  assert.deepEqual(result.findings, ['@x/a (packages/a): README.md has the section "Install" out of order']);
});

test('package-docs reports the six sections of a README that has only a title', async (t) => {
  const root = await makeTree(t, { ...PKG_FILES, 'packages/a/README.md': '# a' });
  const result = await checkPackageDocs(root, {});
  assert.equal(result.findings.length, 6);
  assert.equal(result.findings[0], '@x/a (packages/a): README.md misses the section "Why this package exists"');
});

test('package-docs does not check the sections of an empty README', async (t) => {
  const root = await makeTree(t, { ...PKG_FILES, 'packages/a/README.md': '  \n' });
  const result = await checkPackageDocs(root, {});
  assert.deepEqual(result.findings, ['@x/a (packages/a): README.md is empty']);
});
