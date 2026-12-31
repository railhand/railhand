import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { CommandIo } from '@railhand/core-api';
import { tempDir } from '@railhand/core-testkit';
import { prepareStart, type PreparedStart } from '../../src/plugins/start.ts';
import { moduleManifest, write, writePlugin, type FakePlugin } from '../plugins/helpers.ts';

/** A module with a real zod config schema for the block `markdown`. */
const MARKDOWN_CODE = `import { z } from 'zod';
const block = z.strictObject({ dir: z.string().default('~/railhand'), pollSeconds: z.number().default(60) });
export default {
  id: 'markdown',
  configSchema: z.strictObject({ markdown: block.prefault({}) }),
  create: async (config) => ({ adapters: [], config }),
  check: async () => ({ ok: true, message: 'fine', warnings: ['a warning'] }),
};
`;

/** A module that reads the shared core list `codeHosts` with its own defaults. */
const HOSTS_CODE = `import { z } from 'zod';
const host = z.strictObject({ id: z.string(), type: z.string(), apiUrl: z.string(), orgs: z.array(z.string()).default([]), botReviewer: z.string().default('none'), reviewers: z.array(z.string()).default([]), reviewerTeams: z.array(z.string()).default([]), auth: z.looseObject({}) });
export default {
  id: 'hosts',
  configSchema: z.strictObject({ codeHosts: z.array(host).default([]) }),
  create: async (config) => ({ adapters: [], config }),
  check: async () => ({ ok: true, message: 'fine' }),
};
`;

export const MARKDOWN_MANIFEST = moduleManifest('markdown', {
  configKeys: ['markdown'],
  provides: { adapters: [{ port: 'IssueTracker', id: 'markdown' }], commands: ['hello'] },
});

/** Output of a command, in lists. */
export interface Output extends CommandIo {
  lines: string[];
  errors: string[];
}

export function output(): Output {
  const lines: string[] = [];
  const errors: string[] = [];
  return { lines, errors, out: (text) => lines.push(text), err: (text) => errors.push(text) };
}

/** Plugins folder with the `markdown` module and a content pack with the preset `team`. */
export async function prepare(t: TestContext, yaml: string, env: Record<string, string> = {}, options: { withHosts?: boolean; plugins?: readonly FakePlugin[] } = {}): Promise<{ prepared: PreparedStart; root: string }> {
  const root = await tempDir(t);
  // A folder name has no `/`, so a scoped package name is flattened like `plugin add` does it.
  for (const plugin of options.plugins ?? []) await writePlugin(`${root}/plugins`, plugin.name.replace('@', '').replace('/', '-'), plugin);
  if (options.withHosts === true) await writePlugin(`${root}/plugins`, 'hosts', { name: 'hosts', manifest: moduleManifest('hosts', { configKeys: ['codeHosts'] }), linkZod: true, code: HOSTS_CODE });
  await writePlugin(`${root}/plugins`, 'markdown', { name: '@railhand/markdown', manifest: MARKDOWN_MANIFEST, linkZod: true, code: MARKDOWN_CODE });
  await writePlugin(`${root}/plugins`, 'team', { name: 'team-pack', manifest: { kind: 'content-pack', coreApi: 1 }, files: { 'presets/team.yaml': 'extraContext: from the team preset\n' } });
  await write(`${root}/config.yaml`, yaml.replaceAll('$PLUGINS', `${root}/plugins`));
  const result = await prepareStart({ args: ['--config', `${root}/config.yaml`], env, platform: 'linux', home: '/home/j' });
  assert.ok(result.ok, result.ok ? '' : result.error.join('\n'));
  return { prepared: result.value, root };
}

export const CONFIG = 'plugins: { dir: $PLUGINS }\nuser: { name: jdoe }\nmarkdown: { pollSeconds: 30 }\nmodules: { coverage: [], bestPractices: none, agent: markdown }\n';
