import assert from 'node:assert/strict';
import { mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { directoryLinkType, tempDir } from '@railhand/core-testkit';
import { loadPlugins } from '../../src/plugins/load.ts';
import { buildRegistry, type Registry } from '../../src/plugins/registry.ts';
import { registrySources } from '../../src/prompts/sources.ts';
import { write, writePlugin } from './helpers.ts';

const PACK = '@test/pack';
const prompt = (text: string): string => `---\noutputSchema: spec\n---\n${text}\n`;
const WINDOWS_FILE_LINK = process.platform === 'win32' && 'a file link needs a privilege on Windows';

interface Built {
  registry: Registry;
  /** The IDs that more than one file of one folder has. */
  duplicates: string[];
}

/** Builds the registry of a pack with `write-spec` and the given override folders. */
async function build(t: TestContext, overrides: { prompts?: string; skills?: string }): Promise<Built> {
  const root = await tempDir(t);
  await writePlugin(root, 'pack', { name: PACK, manifest: { kind: 'prompt-pack', coreApi: 1 }, files: { 'prompts/spec/write-spec.md': prompt('pack') } });
  const loaded = await loadPlugins({ pluginsDir: root, coreZodVersion: '4.0.0' });
  const config = { prompts: { pack: PACK, overrideDir: overrides.prompts }, skills: { overrideDir: overrides.skills } };
  const result = buildRegistry(loaded.plugins, config);
  assert.ok(result.ok, result.ok ? '' : JSON.stringify(result.error));
  const sources = registrySources(result.value, config);
  return { registry: result.value, duplicates: (['prompt', 'skill'] as const).flatMap((kind) => sources.duplicates(kind).map((entry) => entry.id)) };
}

test('TC-222 an override prompt is found in a folder of any depth (AC-603.1)', async (t) => {
  const dir = await tempDir(t);
  await write(join(dir, 'team', 'spec', 'write-spec.md'), prompt('mine'));
  const { registry } = await build(t, { prompts: dir });
  assert.equal(registry.lookup('prompt', 'write-spec')?.file, join(dir, 'team', 'spec', 'write-spec.md'));
});

test('a prompt of a plugin that the manifest names is found in a folder of any depth', async (t) => {
  const root = await tempDir(t);
  await writePlugin(root, 'deep', { name: 'deep', manifest: { kind: 'content-pack', coreApi: 1, provides: { prompts: ['extra'] } }, files: { 'prompts/a/b/extra.md': prompt('deep') } });
  const loaded = await loadPlugins({ pluginsDir: root, coreZodVersion: '4.0.0' });
  const result = buildRegistry(loaded.plugins, { prompts: { pack: PACK }, skills: {} });
  assert.ok(result.ok);
  assert.equal(result.value.lookup('prompt', 'extra')?.file, join(root, 'deep', 'prompts', 'a', 'b', 'extra.md'));
});

test('a linked override file is used', { skip: WINDOWS_FILE_LINK }, async (t) => {
  const dir = await tempDir(t);
  const dotfiles = await tempDir(t);
  await write(join(dotfiles, 'write-spec.md'), prompt('mine'));
  await symlink(join(dotfiles, 'write-spec.md'), join(dir, 'write-spec.md'));
  const { registry } = await build(t, { prompts: dir });
  assert.equal(registry.lookup('prompt', 'write-spec')?.file, join(dir, 'write-spec.md'));
});

test('linked group and skill folders are used, and a link that points back ends the walk', async (t) => {
  const dir = await tempDir(t);
  const skills = await tempDir(t);
  const dotfiles = await tempDir(t);
  await write(join(dotfiles, 'spec', 'write-spec.md'), prompt('mine'));
  await write(join(dotfiles, 'code-smells', 'SKILL.md'), 'x');
  await symlink(join(dotfiles, 'spec'), join(dir, 'spec'), directoryLinkType());
  await symlink(dir, join(dotfiles, 'spec', 'back'), directoryLinkType());
  await symlink(join(dotfiles, 'code-smells'), join(skills, 'code-smells'), directoryLinkType());
  const { registry, duplicates } = await build(t, { prompts: dir, skills });
  assert.equal(registry.lookup('prompt', 'write-spec')?.file, join(dir, 'spec', 'write-spec.md'));
  assert.equal(registry.lookup('skill', 'code-smells')?.origin, 'override');
  assert.deepEqual(duplicates, []);
});

test('folders that start with a dot are not read, so a Kubernetes ConfigMap mount gives each file once', { skip: WINDOWS_FILE_LINK }, async (t) => {
  const dir = await tempDir(t);
  await mkdir(join(dir, '..2026_10_28'));
  await write(join(dir, '..2026_10_28', 'write-spec.md'), prompt('mine'));
  await symlink('..2026_10_28', join(dir, '..data'), 'dir');
  await symlink(join('..data', 'write-spec.md'), join(dir, 'write-spec.md'));
  const { registry, duplicates } = await build(t, { prompts: dir });
  assert.deepEqual(registry.overrideFiles, [join(dir, 'write-spec.md')]);
  assert.deepEqual(duplicates, []);
});
