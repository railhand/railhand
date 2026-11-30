import assert from 'node:assert/strict';
import { tempDir } from '@railhand/core-testkit';
import { loadPlugins } from '../../src/plugins/load.ts';
import { buildRegistry } from '../../src/plugins/registry.ts';
import type { Registry } from '../../src/plugins/registry.ts';
import { registrySources } from '../../src/prompts/sources.ts';
import { FilePromptStore } from '../../src/prompts/store.ts';
import { write, writePlugin } from '../plugins/helpers.ts';

export const PACK = '@test/prompts';

/** A prompt file for a test pack. The body is test text only. */
export function promptFile(id: string, options: { role?: string; schema?: string; variables?: string[]; skills?: string[]; body?: string; version?: number } = {}): string {
  const front = [
    '---',
    `id: ${id}`,
    `version: ${String(options.version ?? 1)}`,
    `description: Test prompt ${id}`,
    `role: ${options.role ?? 'architect'}`,
    `skills: [${(options.skills ?? []).join(', ')}]`,
    `outputSchema: ${options.schema ?? 'spec'}`,
    `variables: [${(options.variables ?? []).join(', ')}]`,
    '---',
  ];
  return `${front.join('\n')}\n${options.body ?? `Body of ${id}.`}\n`;
}

/** A role file for a test pack. */
export function roleFile(id: string, options: { model?: string; skills?: string[]; extra?: string; charter?: string } = {}): string {
  const lines = ['---', `id: ${id}`, `title: ${id} title`, `description: Test role ${id}`, `skills: [${(options.skills ?? []).join(', ')}]`];
  if (options.model !== undefined) lines.push(`model: ${options.model}`);
  if (options.extra !== undefined) lines.push(options.extra);
  return `${lines.join('\n')}\n---\n${options.charter ?? `Charter of ${id}.`}\n`;
}

/** A `SKILL.md` text. */
export function skillFile(name: string, options: { description?: string; lines?: number } = {}): string {
  const head = `---\nname: ${name}\ndescription: ${options.description ?? `Use when you test ${name}`}\n---\n`;
  const extra = Array.from({ length: Math.max(0, (options.lines ?? 6) - 5) }, (_unused, index) => `line ${String(index)}`).join('\n');
  return `${head}Skill text.\n${extra}\n`;
}

/** The files of a small test pack: two writer prompts, their reviewers, three roles and one skill. */
export function basePackFiles(): Record<string, string> {
  return {
    'prompts/spec/write-spec.md': promptFile('write-spec', { variables: ['issueKey'], body: 'Write the spec for {{issueKey}}.' }),
    'prompts/spec/review-spec.md': promptFile('review-spec', { role: 'quality-engineer', schema: 'findings', variables: ['spec'], body: 'Review {{spec}}.' }),
    'prompts/code/implement-part.md': promptFile('implement-part', { role: 'developer', schema: 'agent-result', variables: ['specPart', 'leadHint'], skills: ['code-smells'], body: 'Implement {{specPart}}.' }),
    'prompts/review/review-code-spec.md': promptFile('review-code-spec', { role: 'quality-engineer', schema: 'findings', variables: ['diff'], body: 'Review {{diff}}.' }),
    'roles/architect.md': roleFile('architect', { model: 'model-a' }),
    'roles/developer.md': roleFile('developer', { skills: ['code-smells'] }),
    'roles/quality-engineer.md': roleFile('quality-engineer', { model: 'model-q' }),
    'skills/code-smells/SKILL.md': skillFile('code-smells'),
  };
}

/** A built store from a pack in a temp folder, and optional override files. */
export interface TestStore {
  store: FilePromptStore;
  registry: Registry;
  root: string;
  overrideDir: string;
  skillOverrideDir: string;
}

export async function makeStore(
  t: Parameters<typeof tempDir>[0],
  files: Record<string, string> = basePackFiles(),
  overrides: { prompts?: Record<string, string>; skills?: Record<string, string> } = {},
  extraPlugins: { name: string; manifest: unknown; files: Record<string, string> }[] = [],
): Promise<TestStore> {
  const root = await tempDir(t);
  const overrideDir = await tempDir(t);
  const skillOverrideDir = await tempDir(t);
  await writePlugin(root, 'pack', { name: PACK, version: '2.5.0', manifest: { kind: 'prompt-pack', coreApi: 1 }, files });
  for (const plugin of extraPlugins) await writePlugin(root, plugin.name.replaceAll('/', '-'), plugin);
  for (const [path, text] of Object.entries(overrides.prompts ?? {})) await write(`${overrideDir}/${path}`, text);
  for (const [path, text] of Object.entries(overrides.skills ?? {})) await write(`${skillOverrideDir}/${path}`, text);
  const loaded = await loadPlugins({ pluginsDir: root, coreZodVersion: '4.0.0' });
  assert.deepEqual(loaded.errors, []);
  const config = { prompts: { pack: PACK, overrideDir }, skills: { overrideDir: skillOverrideDir } };
  const built = buildRegistry(loaded.plugins, config);
  assert.ok(built.ok, JSON.stringify(built.ok ? '' : built.error));
  const store = await FilePromptStore.load(registrySources(built.value, config));
  return { store, registry: built.value, root, overrideDir, skillOverrideDir };
}
