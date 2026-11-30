import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { z } from 'zod';
import { loadConfig } from '../../src/config/load.ts';
import type { Config } from '../../src/config/types.ts';
import { memoryFiles } from '../config/helpers.ts';
import { loadPlugins } from '../../src/plugins/load.ts';
import { buildRegistry, type Registry } from '../../src/plugins/registry.ts';
import { moduleManifest, writePlugin, type FakePlugin } from './helpers.ts';

export const BASE_YAML = 'modules:\n  coverage: []\n  bestPractices: none\nuser: { name: jdoe }\n';

/** A module with the given ports. */
export function portModule(id: string, ports: [string, string][], extra: Record<string, unknown> = {}): FakePlugin {
  const adapters = ports.map(([port, adapter]) => ({ port, id: adapter }));
  return { name: `pkg-${id}`, manifest: moduleManifest(id, { provides: { adapters }, ...extra }) };
}

export const TRACKER = portModule('markdown', [['IssueTracker', 'markdown']]);
export const AGENT = portModule('claude-code', [['AgentRunner', 'claude-code']]);

/** What `setup` gives back. */
export interface Setup {
  config: Config;
  registry: Registry;
  root: string;
}

/** Writes the plugins into a temp folder, loads them, builds the registry and loads the config. */
export async function setup(t: TestContext, plugins: FakePlugin[], yaml: string, env: Record<string, string> = {}): Promise<Setup> {
  const root = await tempDir(t);
  for (const plugin of plugins) await writePlugin(root, plugin.name, plugin);
  const loaded = await loadPlugins({ pluginsDir: root, coreZodVersion: '4.0.0' });
  assert.deepEqual(loaded.errors, []);
  const built = buildRegistry(loaded.plugins, { prompts: { pack: '@railhand/prompts' }, skills: {} });
  assert.ok(built.ok, built.ok ? '' : JSON.stringify(built.error));
  const blocks: Record<string, z.ZodType> = {};
  for (const plugin of built.value.plugins) for (const key of plugin.manifest.configKeys) blocks[key] = z.looseObject({});
  const files = memoryFiles({ '/c.yaml': yaml });
  const config = loadConfig({ args: [], env: { RAILHAND_CONFIG: '/c.yaml', ...env }, platform: 'linux', home: '/home/j', files, modules: { blocks, roleIds: built.value.ids('role') } });
  assert.ok(config.ok, config.ok ? '' : JSON.stringify(config.error));
  return { config: config.value.config, registry: built.value, root };
}
