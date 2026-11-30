import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { outputSchemas } from '@railhand/core-api';
import { buildRegistry, checkPrompts, CORE_API_MAJOR, CORE_PROMPT_IDS, FilePromptStore, loadPlugins, registrySources } from '@railhand/core-engine';
import { PACK_ROOT } from './helpers.ts';

const temp: string[] = [];
after(async () => {
  for (const dir of temp) await rm(dir, { recursive: true, force: true });
});

test('TC-2003 the loader and the registry of core-engine accept the pack and the start check finds no error', async () => {
  const pluginsDir = await mkdtemp(join(tmpdir(), 'railhand-pack-'));
  temp.push(pluginsDir);
  const dir = join(pluginsDir, 'prompts');
  await mkdir(dir);
  for (const name of ['package.json', 'prompts', 'roles', 'skills']) await cp(join(PACK_ROOT, name), join(dir, name), { recursive: true });

  const loaded = await loadPlugins({ pluginsDir });
  assert.deepEqual(loaded.errors, []);
  assert.equal(loaded.plugins.length, 1);

  const config = { prompts: { pack: '@railhand/prompts' }, skills: {} };
  const built = buildRegistry(loaded.plugins, config);
  assert.ok(built.ok);
  const store = await FilePromptStore.load(registrySources(built.value, config));
  assert.deepEqual(store.problems, []);
  const needs = { promptIds: CORE_PROMPT_IDS, coreApi: CORE_API_MAJOR, packs: [{ name: '@railhand/prompts', coreApi: 1 }] };
  assert.deepEqual(checkPrompts(store, needs, outputSchemas), []);
  assert.equal(store.packOf('prompt', 'write-spec')?.name, '@railhand/prompts');
});
