import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { prepareStart, moduleBlocks } from '../../src/plugins/start.ts';
import { CONFIG, prepare } from '../commands/helpers.ts';
import { moduleManifest, write, writePlugin } from './helpers.ts';

test('TC-215 a preset ID of an installed content pack is merged in the start order', async (t) => {
  const { prepared } = await prepare(t, `extends: team\n${CONFIG}`);
  assert.equal(prepared.loaded.config.extraContext, 'from the team preset');
  assert.ok(prepared.loaded.configFiles.some((file) => file.endsWith(join('presets', 'team.yaml'))));
});

test('TC-215 a preset ID sets prompts.pack and prompts.overrideDir, and the registry uses them', async (t) => {
  const root = await tempDir(t);
  const plugins = `${root}/plugins`;
  await write(join(root, 'mine', 'write-spec.md'), '---\noutputSchema: spec\n---\nmine\n');
  await writePlugin(plugins, 'company', { name: '@yourcompany/company-prompts', manifest: { kind: 'prompt-pack', coreApi: 1 }, files: { 'prompts/spec/review-spec.md': '---\noutputSchema: findings\n---\nx\n' } });
  const preset = `prompts: { pack: '@yourcompany/company-prompts', overrideDir: '${join(root, 'mine')}' }\n`;
  await writePlugin(plugins, 'team', { name: 'team-pack', manifest: { kind: 'content-pack', coreApi: 1 }, files: { 'presets/team.yaml': preset } });
  await write(`${root}/c.yaml`, `extends: team\nplugins: { dir: ${plugins} }\n`);
  const result = await prepareStart({ args: ['--config', `${root}/c.yaml`], env: {}, platform: process.platform, home: root });
  assert.ok(result.ok, result.ok ? '' : result.error.join('\n'));
  const { registry, loaded } = result.value;
  assert.equal(registry.lookup('prompt', 'review-spec')?.packageName, '@yourcompany/company-prompts');
  assert.deepEqual(registry.overrideFiles, [join(root, 'mine', 'write-spec.md')]);
  assert.equal(loaded.config.prompts.pack, '@yourcompany/company-prompts');
  assert.equal(loaded.configFiles.filter((file) => file.endsWith('team.yaml')).length, 1);
});

test('TC-205 the module block is only known after the plugins are loaded (two steps)', async (t) => {
  const root = await tempDir(t);
  await write(`${root}/c.yaml`, 'markdown: { pollSeconds: 5 }\n');
  const early = await prepareStart({ args: ['--config', `${root}/c.yaml`], env: {}, platform: 'linux', home: root });
  assert.ok(!early.ok);
  assert.match(early.error.join('\n'), /\[step 9\] markdown: unknown key markdown/);
});

test('TC-217 a plugin error and a config error stop the start with lines for the user', async (t) => {
  const root = await tempDir(t);
  await write(`${root}/c.yaml`, `plugins: { dir: ${root}/plugins }\n`);
  await write(`${root}/plugins/bad/package.json`, JSON.stringify({ name: 'bad', railhand: { kind: 'module', coreApi: 'x' } }));
  const result = await prepareStart({ args: ['--config', `${root}/c.yaml`], env: {}, platform: 'linux', home: root });
  assert.ok(!result.ok);
  assert.match(result.error.join('\n'), /\[start\] .*railhand\.coreApi/);
  await write(`${root}/c2.yaml`, 'limits: { nope: 1 }\n');
  const bad = await prepareStart({ args: ['--config', `${root}/c2.yaml`], env: {}, platform: 'linux', home: root });
  assert.ok(!bad.ok);
  assert.match(bad.error[0] ?? '', /\[step 4\] limits\.nope/);
});

test('TC-218 a registry error stops the start', async (t) => {
  const root = await tempDir(t);
  await write(`${root}/c.yaml`, `plugins: { dir: ${root}/plugins }\n`);
  await writePlugin(`${root}/plugins`, 'a', { name: 'a', manifest: moduleManifest('same') });
  await writePlugin(`${root}/plugins`, 'b', { name: 'b', manifest: moduleManifest('same') });
  const result = await prepareStart({ args: ['--config', `${root}/c.yaml`], env: {}, platform: 'linux', home: root });
  assert.ok(!result.ok);
  assert.match(result.error.join('\n'), /a and b have the same module ID "same"/);
});

test('TC-205 a module whose configSchema is not an object with its configKeys stops the start', async (t) => {
  const root = await tempDir(t);
  await write(`${root}/c.yaml`, `plugins: { dir: ${root}/plugins }\n`);
  await writePlugin(`${root}/plugins`, 'm', { name: 'm', manifest: moduleManifest('m', { configKeys: ['m'] }) });
  const result = await prepareStart({ args: ['--config', `${root}/c.yaml`], env: {}, platform: 'linux', home: root });
  assert.ok(!result.ok);
  assert.match(result.error.join('\n'), /configSchema must be an object schema with the key "m"/);
  assert.deepEqual(moduleBlocks([]), { blocks: {}, errors: [] });
});

test('TC-218 a module that reads codeHosts gets the core list and the core schema stays the only owner', async (t) => {
  const root = await tempDir(t);
  const code = [
    "import { z } from 'zod';",
    "const host = z.strictObject({ id: z.string(), type: z.string(), apiUrl: z.string().default('https://api.github.com') }).passthrough();",
    "export default { id: 'host', configSchema: z.strictObject({ codeHosts: z.array(host).default([]) }), create: async (config) => ({ adapters: [], config }), check: async () => ({ ok: true, message: 'fine' }) };",
  ].join('\n');
  await write(`${root}/c.yaml`, `plugins: { dir: ${root}/plugins }\ncodeHosts:\n  - { id: public, type: host, apiUrl: 'https://api.github.com', auth: { tokenEnv: A_TOKEN } }\n`);
  await writePlugin(`${root}/plugins`, 'h', { name: 'h', manifest: moduleManifest('host', { configKeys: ['codeHosts'] }), linkZod: true, code });
  const result = await prepareStart({ args: ['--config', `${root}/c.yaml`], env: {}, platform: 'linux', home: root });
  assert.ok(result.ok, result.ok ? '' : result.error.join('\n'));
  assert.equal(result.value.loaded.config.codeHosts.length, 1);
  assert.equal(result.value.loaded.config.codeHosts[0]?.auth.tokenEnv, 'A_TOKEN');
});

test('the check of a changed file gives the loaded config of the same start, with the file text in place of the file', async (t) => {
  const { prepared, root } = await prepare(t, CONFIG);
  assert.equal(prepared.loaded.configPath, `${root}/config.yaml`);
  const same = prepared.recheck({ path: prepared.loaded.configPath, text: CONFIG.replaceAll('$PLUGINS', `${root}/plugins`) });
  assert.ok(same.ok);
  assert.deepEqual(same.value.config, prepared.loaded.config);
  const changed = prepared.recheck({ path: prepared.loaded.configPath, text: `${CONFIG.replaceAll('$PLUGINS', `${root}/plugins`)}markdown: { pollSeconds: 5 }\n`.replace('markdown: { pollSeconds: 30 }\n', '') });
  assert.ok(changed.ok);
  assert.deepEqual(changed.value.config.markdown, { dir: '~/railhand'.replace('~', '/home/j'), pollSeconds: 5 });
  const wrong = prepared.recheck({ path: prepared.loaded.configPath, text: 'markdown: { nope: 1 }\n' });
  assert.ok(!wrong.ok);
  assert.match(wrong.error.map((error) => error.path).join(), /markdown\.nope/);
});

test('TC-288 WHEN two content packs have the same preset ID, the first pack in the plugin order wins', async (t) => {
  const root = await tempDir(t);
  const plugins = `${root}/plugins`;
  for (const [folder, name] of [['z-folder', 'a-pack'], ['a-folder', 'b-pack']] as const) {
    await writePlugin(plugins, folder, { name, manifest: { kind: 'content-pack', coreApi: 1 }, files: { 'presets/team.yaml': `extraContext: from ${name}\n` } });
  }
  await write(`${root}/c.yaml`, `extends: team\nplugins: { dir: ${plugins} }\n`);
  const result = await prepareStart({ args: ['--config', `${root}/c.yaml`], env: {}, platform: process.platform, home: root });
  assert.ok(result.ok, result.ok ? '' : result.error.join('\n'));
  // The order is by package name, not by folder name.
  assert.equal(result.value.loaded.config.extraContext, 'from a-pack');
});
