import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { moduleCommandNames } from '../../src/cli/module-command.ts';
import { buildRegistry, type Registry } from '../../src/plugins/registry.ts';
import { loadPlugins } from '../../src/plugins/load.ts';
import type { StartError } from '../../src/plugins/types.ts';
import { moduleManifest, write, writePlugin } from './helpers.ts';

const PACK = '@test/pack';
const prompt = (schema: string, text = 'body'): string => `---\nid: x\noutputSchema: ${schema}\n---\n${text}\n`;

async function packFolder(root: string): Promise<void> {
  await writePlugin(root, 'pack', {
    name: PACK,
    manifest: { kind: 'prompt-pack', coreApi: 1 },
    files: {
      'prompts/spec/write-spec.md': prompt('spec', 'pack'),
      'prompts/spec/review-spec.md': prompt('findings'),
      'roles/architect.md': '---\nid: architect\n---\nx',
      'skills/code-smells/SKILL.md': '---\nname: code-smells\n---\nx',
    },
  });
}

async function build(root: string, overrideDir?: string): Promise<{ registry?: Registry; errors: StartError[] }> {
  const loaded = await loadPlugins({ pluginsDir: root, coreZodVersion: '4.0.0' });
  assert.deepEqual(loaded.errors, []);
  const result = buildRegistry(loaded.plugins, { prompts: { pack: PACK, overrideDir }, skills: {} });
  return result.ok ? { registry: result.value, errors: [] } : { errors: result.error };
}

test('TC-218 two plugins with the same config key or module ID are an error that names both packages', async (t) => {
  const root = await tempDir(t);
  await writePlugin(root, 'a', { name: 'pkg-a', manifest: moduleManifest('a', { configKeys: ['jira'] }) });
  await writePlugin(root, 'b', { name: 'pkg-b', manifest: moduleManifest('b', { configKeys: ['jira'] }) });
  await writePlugin(root, 'c', { name: 'pkg-c', manifest: moduleManifest('a') });
  const { errors } = await build(root);
  const text = errors.map((error) => error.message).join('\n');
  assert.match(text, /pkg-a and pkg-b have the same config key "jira"/);
  assert.match(text, /pkg-a and pkg-c have the same module ID "a"/);
});

test('TC-218 a config key of the core and a duplicate adapter are errors', async (t) => {
  const root = await tempDir(t);
  const adapters = { provides: { adapters: [{ port: 'Notifier', id: 'same' }] } };
  await writePlugin(root, 'a', { name: 'pkg-a', manifest: moduleManifest('a', { configKeys: ['limits'], ...adapters }) });
  await writePlugin(root, 'b', { name: 'pkg-b', manifest: moduleManifest('b', adapters) });
  const text = (await build(root)).errors.map((error) => error.message).join('\n');
  assert.match(text, /the core and pkg-a have the same config key "limits"/);
  assert.match(text, /same adapter Notifier:same/);
});

test('TC-218 a module may read the shared core list codeHosts (D-25), also two modules together', async (t) => {
  const root = await tempDir(t);
  await writePlugin(root, 'a', { name: 'pkg-a', manifest: moduleManifest('a', { configKeys: ['codeHosts'] }) });
  await writePlugin(root, 'b', { name: 'pkg-b', manifest: moduleManifest('b', { configKeys: ['codeHosts'] }) });
  assert.deepEqual((await build(root)).errors, []);
});

test('TC-222 the lookup returns the override file, then the replacing plugin, then the pack', async (t) => {
  const root = await tempDir(t);
  await packFolder(root);
  await writePlugin(root, 'repl', {
    name: 'repl-plugin',
    manifest: { kind: 'content-pack', coreApi: 1, provides: { prompts: ['write-spec'] }, replaces: ['prompt:write-spec'] },
    files: { 'prompts/write-spec.md': prompt('spec', 'plugin') },
  });
  const overrides = `${await tempDir(t)}/override`;
  await write(`${overrides}/write-spec.md`, prompt('spec', 'override'));
  const plain = (await build(root)).registry;
  assert.equal(plain?.lookup('prompt', 'write-spec')?.origin, 'plugin');
  assert.equal(plain.lookup('prompt', 'write-spec')?.packageName, 'repl-plugin');
  assert.equal(plain.lookup('prompt', 'review-spec')?.origin, 'pack');
  assert.equal(plain.lookup('role', 'architect')?.packageName, PACK);
  assert.equal(plain.lookup('skill', 'code-smells')?.origin, 'pack');
  assert.equal(plain.lookup('prompt', 'nothing'), undefined);
  const withOverride = (await build(root, overrides)).registry;
  assert.equal(withOverride?.lookup('prompt', 'write-spec')?.origin, 'override');
  assert.deepEqual(withOverride.overrideFiles, [join(overrides, 'write-spec.md')]);
  assert.deepEqual(withOverride.ids('role'), ['architect']);
  assert.deepEqual(withOverride.find('repl-plugin')?.manifest.replaces, ['prompt:write-spec']);
});

test('TC-222 the order is fixed: distribution first, then plugin folders by name', async (t) => {
  const root = await tempDir(t);
  await writePlugin(root, 'zz', { name: 'aaa-last-folder', manifest: moduleManifest('zz') });
  await writePlugin(root, 'aa', { name: 'zzz-first-folder', manifest: moduleManifest('aa') });
  const registry = (await build(root)).registry;
  assert.deepEqual(registry?.plugins.map((plugin) => plugin.packageName), ['aaa-last-folder', 'zzz-first-folder']);
  assert.equal(registry.find('aa')?.packageName, 'zzz-first-folder');
  assert.equal(registry.find('aaa-last-folder')?.manifest.id, 'zz');
  assert.ok(registry.adaptersOf('Notifier').some((adapter) => adapter.id === 'console'));
});

test('TC-223 the five error setups of AC-210.3 give one error each', async (t) => {
  const root = await tempDir(t);
  await packFolder(root);
  const content = (name: string, provides: Record<string, string[]>, replaces: string[], files: Record<string, string>) =>
    writePlugin(root, name, { name, manifest: { kind: 'content-pack', coreApi: 1, provides, replaces }, files });
  await content('dup-a', { roles: ['dev'] }, [], { 'roles/dev.md': 'x' });
  await content('dup-b', { roles: ['dev'] }, [], { 'roles/dev.md': 'y' });
  await content('twice-a', { skills: ['code-smells'] }, ['skill:code-smells'], { 'skills/code-smells/SKILL.md': 'a' });
  await content('twice-b', { skills: ['code-smells'] }, ['skill:code-smells'], { 'skills/code-smells/SKILL.md': 'b' });
  await content('no-target', { roles: ['ghost'] }, ['role:ghost'], { 'roles/ghost.md': 'x' });
  await content('schema', { prompts: ['review-spec'] }, ['prompt:review-spec'], { 'prompts/review-spec.md': prompt('plan') });
  await content('named', { prompts: ['absent'] }, [], {});
  await content('replace-only', {}, ['role:architect'], {});
  const codes = (await build(root)).errors.map((error) => error.code).sort();
  assert.deepEqual(codes, ['item-duplicate', 'item-missing', 'item-missing', 'item-replace-missing', 'item-replaced-twice', 'item-schema']);
});

test('TC-223 a replacing prompt with the same outputSchema is accepted', async (t) => {
  const root = await tempDir(t);
  await packFolder(root);
  await writePlugin(root, 'ok', {
    name: 'ok',
    manifest: { kind: 'content-pack', coreApi: 1, provides: { prompts: ['review-spec'] }, replaces: ['prompt:review-spec'] },
    files: { 'prompts/review-spec.md': prompt('findings', 'mine') },
  });
  const { registry, errors } = await build(root);
  assert.deepEqual(errors, []);
  assert.equal(registry?.lookup('prompt', 'review-spec')?.packageName, 'ok');
});

test('TC-217 review checks and commands of the manifests are listed', async (t) => {
  const root = await tempDir(t);
  await writePlugin(root, 'm', {
    name: 'm-pkg',
    manifest: moduleManifest('m', { provides: { commands: ['check-it'], reviewChecks: [{ id: 'rc', description: 'd', prompt: 'p', role: 'quality-engineer' }] } }),
  });
  const { registry } = await build(root);
  assert.ok(registry);
  assert.deepEqual(moduleCommandNames(registry), [{ moduleId: 'm', name: 'check-it' }]);
  assert.equal(registry.reviewChecks[0]?.packageName, 'm-pkg');
  assert.deepEqual(registry.reviewChecks[0].appliesTo, ['**/*']);
});

test('TC-223 a replacing prompt with a broken header names the YAML problem', async (t) => {
  const root = await tempDir(t);
  await packFolder(root);
  await writePlugin(root, 'broken', {
    name: 'broken',
    manifest: { kind: 'content-pack', coreApi: 1, provides: { prompts: ['review-spec'] }, replaces: ['prompt:review-spec'] },
    files: { 'prompts/review-spec.md': '---\noutputSchema: [findings\n---\nmine\n' },
  });
  const { errors } = await build(root);
  assert.equal(errors[0]?.code, 'item-schema');
  assert.match(errors[0].message, /review-spec\.md/);
  assert.match(errors[0].message, /YAML/i);
});

test('TC-223 a prompt file in the override folder with another outputSchema than the original is a start error', async (t) => {
  const root = await tempDir(t);
  await packFolder(root);
  const overrides = `${await tempDir(t)}/override`;
  await write(`${overrides}/review-spec.md`, prompt('plan'));
  const { errors } = await build(root, overrides);
  assert.equal(errors.length, 1);
  assert.equal(errors[0]?.code, 'item-schema');
  assert.match(errors[0].message, /prompt:review-spec/);
  assert.match(errors[0].message, /plan instead of findings/);
  assert.match(errors[0].message, /override/);
});

test('TC-223 an override prompt with the same outputSchema, or without an original, is accepted', async (t) => {
  const root = await tempDir(t);
  await packFolder(root);
  const overrides = `${await tempDir(t)}/override`;
  await write(`${overrides}/review-spec.md`, prompt('findings', 'mine'));
  await write(`${overrides}/brand-new.md`, prompt('plan'));
  const { registry, errors } = await build(root, overrides);
  assert.deepEqual(errors, []);
  assert.equal(registry?.lookup('prompt', 'review-spec')?.origin, 'override');
});

test('TC-223 an override prompt with a broken header names the YAML problem and the file', async (t) => {
  const root = await tempDir(t);
  await packFolder(root);
  const overrides = `${await tempDir(t)}/override`;
  await write(`${overrides}/review-spec.md`, '---\noutputSchema: [findings\n---\nmine\n');
  const { errors } = await build(root, overrides);
  assert.equal(errors[0]?.code, 'item-schema');
  assert.match(errors[0].message, /review-spec\.md/);
  assert.match(errors[0].message, /YAML/i);
});

test('TC-223 the outputSchema check reads a header with a BOM and with spaces after --- like the prompt store', async (t) => {
  const root = await tempDir(t);
  await packFolder(root);
  const same = `${await tempDir(t)}/override`;
  await write(`${same}/review-spec.md`, `\uFEFF---  \noutputSchema: findings\n---\t\nmine\n`);
  const accepted = await build(root, same);
  assert.deepEqual(accepted.errors, []);
  await write(`${root}/pack/prompts/spec/write-spec.md`, `\uFEFF${prompt('spec', 'pack')}`);
  const other = `${await tempDir(t)}/override`;
  await write(`${other}/write-spec.md`, `\uFEFF${prompt('plan')}`);
  const { errors } = await build(root, other);
  assert.deepEqual(errors.map((error) => error.code), ['item-schema']);
  assert.match(errors[0]?.message ?? '', /plan instead of spec/);
});
