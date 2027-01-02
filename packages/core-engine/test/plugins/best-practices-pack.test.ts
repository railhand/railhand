import assert from 'node:assert/strict';
import { realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir, testModuleContext } from '@railhand/core-testkit';
import type { ModuleContext, ModuleInstance } from '@railhand/core-api';
import { loadPlugins } from '../../src/plugins/load.ts';
import { startChecks } from '../../src/plugins/start-checks.ts';
import { startModules } from '../../src/plugins/start-modules.ts';
import { OPEN_SCHEMA, writePlugin } from './helpers.ts';
import type { FakePlugin } from './helpers.ts';
import { AGENT, BASE_YAML, setup, TRACKER } from './start-helpers.ts';

const COMPANY = { name: 'yourcompany-best-practices', manifest: { kind: 'best-practices-pack', coreApi: 1 } };
const OTHERS = [
  { name: 'yourcompany-rules', manifest: { kind: 'content-pack', coreApi: 1 } },
  { name: 'yourcompany-prompts', manifest: { kind: 'prompt-pack', coreApi: 1 } },
];

/** A module that keeps the context that it got, so the test can ask it. */
function keepsContext(module: FakePlugin, id: string): FakePlugin {
  return { ...module, code: `export default { id: '${id}', configSchema: ${OPEN_SCHEMA}, create: async (_config, ctx) => ({ adapters: [], ctx }), check: async () => ({ ok: true, message: 'fine' }) };\n` };
}

test('TC-292 every module gets the folder of a loaded best-practices pack by its package name', async (t) => {
  const { config, registry, root } = await setup(t, [keepsContext(TRACKER, 'markdown'), keepsContext(AGENT, 'claude-code'), COMPANY, ...OTHERS], BASE_YAML);
  const createContext = async (id: string) => testModuleContext({ moduleId: id });
  const started = await startModules({ config, registry, command: 'run-once', platform: 'linux', createContext });
  assert.deepEqual(started.errors, []);
  assert.equal(started.live.length, 2);
  for (const { instance } of started.live) {
    const { ctx } = instance as ModuleInstance & { ctx: ModuleContext };
    assert.equal(ctx.bestPracticesPackDir?.(COMPANY.name), await realpath(join(root, COMPANY.name)));
    for (const name of ['yourcompany-rules', 'yourcompany-prompts', 'pkg-markdown', 'unknown']) assert.equal(ctx.bestPracticesPackDir(name), undefined, name);
  }
});

test('TC-293 a plugins.dir pack cannot take the name of a bundled pack', async (t) => {
  const distributionDir = await tempDir(t);
  const pluginsDir = await tempDir(t);
  await writePlugin(join(distributionDir, 'node_modules'), COMPANY.name, COMPANY);
  await writeFile(join(distributionDir, 'package.json'), JSON.stringify({ dependencies: { [COMPANY.name]: '1.0.0' } }));
  await writePlugin(pluginsDir, 'yourcompany-best-practices', COMPANY);
  const loaded = await loadPlugins({ distributionDir, pluginsDir, coreZodVersion: '4.0.0' });
  assert.deepEqual(loaded.errors.map((error) => error.code), ['plugin-duplicate']);
});

test('TC-293 a best-practices pack for another core-api major version stops the start', async (t) => {
  const later = { ...COMPANY, manifest: { ...COMPANY.manifest, coreApi: 2 } };
  const { config, registry } = await setup(t, [TRACKER, AGENT, later], BASE_YAML);
  assert.match(startChecks(config, registry, 'local').map((error) => error.message).join('\n'), /yourcompany-best-practices needs core-api major 2/);
});
