import assert from 'node:assert/strict';
import { mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { directoryLinkType, tempDir } from '@railhand/core-testkit';
import { prepareStart } from '../../src/plugins/start.ts';
import { moduleManifest, write, writePlugin } from './helpers.ts';

/** A module whose block `library` has an `overrideDir`, like `best-practices-library`. */
const LIBRARY_CODE = `import { z } from 'zod';
export default { id: 'library', configSchema: z.strictObject({ library: z.strictObject({ overrideDir: z.string().optional() }).optional() }), create: async () => ({ adapters: [] }), check: async () => ({ ok: true, message: 'fine' }) };
`;

/** Starts with the given config text. The plugin folder has the module `library` and a content pack with the preset `team`. */
async function start(t: TestContext, config: (root: string) => string, env: Record<string, string> = {}) {
  const root = await tempDir(t);
  const plugins = join(root, 'plugins');
  await writePlugin(plugins, 'library', { name: 'library', manifest: moduleManifest('library', { configKeys: ['library'] }), code: LIBRARY_CODE, linkZod: true });
  await writePlugin(plugins, 'team', { name: 'team-pack', manifest: { kind: 'content-pack', coreApi: 1 }, files: { 'presets/team.yaml': `prompts: { overrideDir: '${join(root, 'from-preset')}' }\n` } });
  await write(join(root, 'a file'), 'text');
  await write(join(root, 'c.yaml'), `plugins: { dir: '${plugins}' }\n${config(root)}`);
  const result = await prepareStart({ args: ['--config', join(root, 'c.yaml')], env, platform: process.platform, home: root });
  return { root, result };
}

const errorsOf = (result: Awaited<ReturnType<typeof prepareStart>>): string => (result.ok ? '' : result.error.join('\n'));

test('TC-297 a prompts.overrideDir that does not exist stops the start and names the key, the folder and the file', async (t) => {
  const { root, result } = await start(t, (dir) => `prompts: { overrideDir: '${join(dir, 'no such folder')}' }\n`);
  assert.equal(result.ok, false);
  assert.equal(errorsOf(result), `[step 7] prompts.overrideDir: The folder ${join(root, 'no such folder')} does not exist or is not a folder. Create it or remove the key (file:${join(root, 'c.yaml')})`);
});

test('TC-297 a skills.overrideDir that is a file stops the start with an error and not with a crash', async (t) => {
  const { result } = await start(t, (dir) => `skills: { overrideDir: '${join(dir, 'a file')}' }\n`);
  assert.match(errorsOf(result), /^\[step 7\] skills\.overrideDir: The folder .*a file does not exist or is not a folder\./);
});

test('TC-297 a folder that a variable or a preset names is checked too', async (t) => {
  const fromEnv = await start(t, () => '', { RAILHAND__PROMPTS__OVERRIDE_DIR: '~/missing' });
  assert.match(errorsOf(fromEnv.result), /prompts\.overrideDir: The folder .*missing does not exist.*\(env:RAILHAND__PROMPTS__OVERRIDE_DIR\)$/);
  const fromPreset = await start(t, () => 'extends: team\n');
  assert.match(errorsOf(fromPreset.result), /prompts\.overrideDir: The folder .*from-preset does not exist.*\(file:.*team\.yaml\)$/);
});

test('TC-297 an overrideDir of a module block that does not exist stops the start', async (t) => {
  const { root, result } = await start(t, () => 'library: { overrideDir: ~/missing }\n');
  assert.equal(errorsOf(result), `[step 9] library.overrideDir: The folder ${join(root, 'missing')} does not exist or is not a folder. Create it or remove the key (file:${join(root, 'c.yaml')})`);
});

test('TC-297 folders that exist are accepted, with a space in the name, with ~ and through a link', async (t) => {
  const root = await tempDir(t);
  await mkdir(join(root, 'my prompts'));
  await symlink(join(root, 'my prompts'), join(root, 'linked'), directoryLinkType());
  const config = `prompts: { overrideDir: '~/my prompts' }\nskills: { overrideDir: '${join(root, 'linked')}' }\n`;
  await write(join(root, 'c.yaml'), `plugins: { dir: '${join(root, 'plugins')}' }\n${config}`);
  const result = await prepareStart({ args: ['--config', join(root, 'c.yaml')], env: {}, platform: process.platform, home: root });
  assert.ok(result.ok, errorsOf(result));
});
