import assert from 'node:assert/strict';
import { mkdir, symlink } from 'node:fs/promises';
import { test } from 'node:test';
import { directoryLinkType, tempDir } from '@railhand/core-testkit';
import { loadPlugins, coreZodVersion } from '../../src/plugins/load.ts';
import { hashPackageDir } from '../../src/plugins/package-info.ts';
import { moduleManifest, OPEN_SCHEMA, providerCode, write, writePlugin } from './helpers.ts';

test('TC-217 a valid plugin is loaded and a plugin with a bad manifest stops the start with the key path', async (t) => {
  const root = await tempDir(t);
  await writePlugin(root, 'good', { name: 'good-plugin', manifest: moduleManifest('good') });
  const bad = await writePlugin(root, 'bad', {
    name: 'bad-plugin',
    manifest: moduleManifest('bad', { provides: { reviewChecks: [{ id: 'a', description: 'd', prompt: 'p', role: 'r', baz: 1 }] } }),
  });
  const { plugins, errors } = await loadPlugins({ pluginsDir: root });
  assert.deepEqual(plugins.map((plugin) => plugin.packageName), ['good-plugin']);
  assert.equal(plugins[0]?.provider?.id, 'good');
  assert.equal(errors.length, 1);
  assert.match(errors[0]?.message ?? '', /railhand\.provides\.reviewChecks\.0\.baz/);
  assert.ok((errors[0]?.message ?? '').includes(bad));
  assert.equal(errors[0]?.package, 'bad-plugin');
});

test('TC-217 a folder without package.json or without railhand, and bad JSON, are errors', async (t) => {
  const root = await tempDir(t);
  await write(`${root}/empty/readme.txt`, 'x');
  await write(`${root}/plain/package.json`, JSON.stringify({ name: 'plain' }));
  await write(`${root}/broken/package.json`, '{ nope');
  await write(`${root}/.hidden/package.json`, '{ nope');
  const { plugins, errors } = await loadPlugins({ pluginsDir: root });
  assert.equal(plugins.length, 0);
  assert.equal(errors.length, 3);
  assert.match(errors.map((error) => error.message).join('\n'), /no railhand/);
});

test('TC-217 a missing plugins folder is fine, a bad default export or a wrong ID is an error', async (t) => {
  const root = await tempDir(t);
  assert.deepEqual((await loadPlugins({ pluginsDir: `${root}/none` })).errors, []);
  await writePlugin(root, 'nocheck', { name: 'nocheck', manifest: moduleManifest('nocheck'), code: 'export default { id: "nocheck" };' });
  await writePlugin(root, 'wrongid', { name: 'wrongid', manifest: moduleManifest('wrongid'), code: providerCode('other') });
  await writePlugin(root, 'throws', { name: 'throws', manifest: moduleManifest('throws'), code: 'throw new Error("boom");' });
  const { errors } = await loadPlugins({ pluginsDir: root });
  const text = errors.map((error) => error.message).join('\n');
  assert.match(text, /check: /);
  assert.match(text, /differs from the manifest ID/);
  assert.match(text, /boom/);
});

test('TC-217 packs are loaded without an import and the distribution dependencies are found', async (t) => {
  const root = await tempDir(t);
  const dist = `${root}/dist`;
  await write(`${dist}/package.json`, JSON.stringify({ name: 'dist', dependencies: { 'a-mod': '1', 'a-pack': '1', 'not-plugin': '1', 'absent': '1' } }));
  await writePlugin(`${dist}/node_modules`, 'a-mod', { name: 'a-mod', manifest: moduleManifest('amod') });
  await writePlugin(`${dist}/node_modules`, 'a-pack', { name: 'a-pack', manifest: { kind: 'prompt-pack', coreApi: 1 } });
  await write(`${dist}/node_modules/not-plugin/package.json`, JSON.stringify({ name: 'not-plugin' }));
  const { plugins, errors } = await loadPlugins({ distributionDir: dist, pluginsDir: `${root}/plugins` });
  assert.deepEqual(plugins.map((plugin) => plugin.packageName), ['a-mod', 'a-pack']);
  assert.equal(plugins[0]?.origin, 'distribution');
  assert.equal(plugins[1]?.provider, undefined);
  assert.equal(errors.length, 1);
  assert.match(errors[0]?.message ?? '', /absent/);
});

test('TC-217 a package that is in the distribution and in the plugins folder is an error', async (t) => {
  const root = await tempDir(t);
  const dist = `${root}/dist`;
  await write(`${dist}/package.json`, JSON.stringify({ dependencies: { twice: '1' } }));
  await writePlugin(`${dist}/node_modules`, 'twice', { name: 'twice', manifest: moduleManifest('twice') });
  await writePlugin(`${root}/plugins`, 'twice', { name: 'twice', manifest: moduleManifest('twice') });
  const { errors } = await loadPlugins({ distributionDir: dist, pluginsDir: `${root}/plugins` });
  assert.match(errors[0]?.message ?? '', /installed twice/);
});

test('TC-219 a plugin with another zod major version stops the start and names both versions', async (t) => {
  const root = await tempDir(t);
  await writePlugin(root, 'old', { name: 'old-plugin', manifest: moduleManifest('old'), zod: '3.25.0' });
  await writePlugin(root, 'new', { name: 'new-plugin', manifest: moduleManifest('new'), zod: '4.1.0' });
  const { plugins, errors } = await loadPlugins({ pluginsDir: root, coreZodVersion: '4.6.7' });
  assert.deepEqual(plugins.map((plugin) => plugin.packageName), ['new-plugin']);
  assert.equal(errors.length, 1);
  assert.match(errors[0]?.message ?? '', /old-plugin/);
  assert.match(errors[0]?.message ?? '', /3\.25\.0/);
  assert.match(errors[0]?.message ?? '', /4\.6\.7/);
});

test('TC-219 the core zod version is read from core-api', () => {
  assert.match(coreZodVersion(), /^4\./);
});

test('TC-225 the hash of a package folder changes with its content and ignores node_modules', async (t) => {
  const root = await tempDir(t);
  const dir = await writePlugin(root, 'p', { name: 'p', manifest: moduleManifest('p'), files: { 'node_modules/x/a.js': '1' } });
  const first = hashPackageDir(dir);
  await write(`${dir}/node_modules/x/a.js`, '2');
  assert.equal(hashPackageDir(dir), first);
  await write(`${dir}/extra.txt`, 'new');
  assert.notEqual(hashPackageDir(dir), first);
  assert.match(first, /^[0-9a-f]{64}$/);
});

test('a package.json with a wrong field type or a broken zod package.json is an error with the package name, not an exception', async (t) => {
  const root = await tempDir(t);
  await write(`${root}/typed/package.json`, JSON.stringify({ name: 5, railhand: moduleManifest('typed') }));
  await writePlugin(root, 'brokenzod', { name: 'brokenzod', manifest: moduleManifest('brokenzod') });
  await write(`${root}/brokenzod/node_modules/zod/package.json`, '{ nope');
  const { plugins, errors } = await loadPlugins({ pluginsDir: root });
  assert.equal(plugins.length, 0);
  assert.deepEqual(errors.map((error) => error.package).sort(), ['brokenzod', 'typed']);
  assert.match(errors.find((error) => error.package === 'typed')?.message ?? '', /name/);
});

test('a plugin folder that is a link to a folder is found', async (t) => {
  const root = await tempDir(t);
  const real = await writePlugin(`${root}/dev`, 'linked', { name: 'linked', manifest: moduleManifest('linked') });
  await mkdir(`${root}/plugins`);
  await symlink(real, `${root}/plugins/linked`, directoryLinkType());
  const { plugins, errors } = await loadPlugins({ pluginsDir: `${root}/plugins` });
  assert.deepEqual(errors, []);
  assert.deepEqual(plugins.map((plugin) => plugin.packageName), ['linked']);
});

test('a module with another coreApi major is refused before its code is imported', async (t) => {
  const root = await tempDir(t);
  await writePlugin(root, 'old', { name: 'old', manifest: moduleManifest('old', { coreApi: 2 }), code: 'throw new Error("code ran");' });
  const { plugins, errors } = await loadPlugins({ pluginsDir: root });
  assert.equal(plugins.length, 0);
  assert.equal(errors[0]?.code, 'core-api');
  assert.match(errors[0].message, /core-api major 2/);
  assert.doesNotMatch(errors[0].message, /code ran/);
});

test('a module provider that is a class instance keeps its prototype methods and private fields', async (t) => {
  const root = await tempDir(t);
  const code = `class Provider {
  #message = 'fine';
  id = 'klass';
  configSchema = ${OPEN_SCHEMA};
  create() { return Promise.resolve({ adapters: this.adapters() }); }
  check() { return Promise.resolve({ ok: true, message: this.#message }); }
  adapters() { return []; }
}
export default new Provider();
`;
  await writePlugin(root, 'klass', { name: 'klass', manifest: moduleManifest('klass'), code });
  const { plugins, errors } = await loadPlugins({ pluginsDir: root });
  assert.deepEqual(errors, []);
  const provider = plugins[0]?.provider;
  assert.ok(provider);
  const instance = await provider.create({}, {} as never);
  assert.deepEqual(instance, { adapters: [] });
  assert.deepEqual(await provider.check(instance), { ok: true, message: 'fine' });
});
