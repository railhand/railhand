import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkAllowedDeps } from '../allowed-deps.ts';
import { makeTree, pkg } from './helpers.ts';

const ROOT_PKG = pkg({
  name: 'root',
  workspaces: ['packages/*'],
  devDependencies: { typescript: '6.0.3', eslint: '10.13.0' },
});

test('allowed-deps accepts the allowed libraries with exact versions', async (t) => {
  const root = await makeTree(t, {
    'package.json': ROOT_PKG,
    'packages/a/package.json': pkg({
      name: '@railhand/a',
      dependencies: { zod: '4.6.7', yaml: '2.9.1', '@railhand/b': '0.1.0' },
      peerDependencies: { zod: '>=4.0.0 <5' },
      devDependencies: { '@railhand/b': '0.1.0' },
    }),
  });
  const result = await checkAllowedDeps(root, {});
  assert.deepEqual(result.findings, []);
});

test('allowed-deps names a runtime library that is not on the list', async (t) => {
  const root = await makeTree(t, {
    'package.json': ROOT_PKG,
    'packages/a/package.json': pkg({ name: '@railhand/a', dependencies: { express: '5.0.0' } }),
  });
  const result = await checkAllowedDeps(root, {});
  assert.deepEqual(result.findings, ['@railhand/a: dependency "express" is not allowed']);
});

test('allowed-deps allows ldapts only in auth-ldap', async (t) => {
  const root = await makeTree(t, {
    'package.json': ROOT_PKG,
    'packages/a/package.json': pkg({ name: '@railhand/a', dependencies: { ldapts: '9.2.0' } }),
    'packages/b/package.json': pkg({ name: '@railhand/auth-ldap', dependencies: { ldapts: '9.2.0' } }),
  });
  const result = await checkAllowedDeps(root, {});
  assert.deepEqual(result.findings, [
    '@railhand/a: dependency "ldapts" is only allowed in @railhand/auth-ldap',
  ]);
});

test('allowed-deps checks peer and optional dependencies by name', async (t) => {
  const root = await makeTree(t, {
    'package.json': ROOT_PKG,
    'packages/a/package.json': pkg({
      name: '@railhand/a',
      peerDependencies: { react: '>=19' },
      optionalDependencies: { fastify: '5.0.0' },
    }),
  });
  const result = await checkAllowedDeps(root, {});
  assert.deepEqual(result.findings, [
    '@railhand/a: peerDependency "react" is not allowed',
    '@railhand/a: optionalDependency "fastify" is not allowed',
  ]);
});

test('allowed-deps limits the dev tools to the approved list', async (t) => {
  const root = await makeTree(t, {
    'package.json': pkg({
      name: 'root',
      workspaces: ['packages/*'],
      devDependencies: { jest: '30.0.0', typescript: '6.0.3' },
    }),
  });
  const result = await checkAllowedDeps(root, {});
  assert.deepEqual(result.findings, ['root: devDependency "jest" is not allowed']);
});

test('allowed-deps requires exact versions', async (t) => {
  const root = await makeTree(t, {
    'package.json': ROOT_PKG,
    'packages/a/package.json': pkg({
      name: '@railhand/a',
      dependencies: { zod: '^4.6.7' },
      devDependencies: { '@railhand/b': '*' },
    }),
  });
  const result = await checkAllowedDeps(root, {});
  assert.deepEqual(result.findings, [
    '@railhand/a: dependency "zod" must have an exact version, found "^4.6.7"',
    '@railhand/a: devDependency "@railhand/b" must have an exact version, found "*"',
  ]);
});

test('allowed-deps requires the current version of another workspace package', async (t) => {
  const root = await makeTree(t, {
    'package.json': ROOT_PKG,
    'packages/a/package.json': pkg({
      name: '@railhand/a',
      version: '0.2.0',
      dependencies: { '@railhand/b': '0.1.0' },
      devDependencies: { '@railhand/b': '0.2.0' },
      optionalDependencies: { '@railhand/b': '0.1.0' },
      peerDependencies: { '@railhand/b': '>=0.1.0' },
    }),
    'packages/b/package.json': pkg({ name: '@railhand/b', version: '0.2.0' }),
  });
  const result = await checkAllowedDeps(root, {});
  assert.deepEqual(result.findings, [
    '@railhand/a: dependency "@railhand/b" must have the current version "0.2.0" of that package, found "0.1.0"',
    '@railhand/a: optionalDependency "@railhand/b" must have the current version "0.2.0" of that package, found "0.1.0"',
  ]);
});
