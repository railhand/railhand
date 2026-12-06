import assert from 'node:assert/strict';
import { chmod, cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { bootPrompts } from '../../src/engine/boot.ts';
import { createLogger } from '../../src/log/logger.ts';
import { Masker } from '../../src/log/mask.ts';
import { loadPlugins } from '../../src/plugins/load.ts';
import { buildRegistry } from '../../src/plugins/registry.ts';
import type { Registry } from '../../src/plugins/registry.ts';
import { CORE_PROMPT_IDS } from '../../src/prompts/checks.ts';
import { KNOWN_VARIABLES } from '../../src/prompts/variables.ts';
import { UnitRunner } from '../../src/runs/unit-runner.ts';
import { ScriptedAgent, writes } from '../runs/helpers.ts';

/** The real prompt pack of the repository. It is read by file path, because core-engine never imports a pack. */
const PACK = fileURLToPath(new URL('../../../packs/prompts/', import.meta.url));
const PACK_FILES = ['package.json', 'prompts', 'roles', 'skills'];
const PACK_NAME = '@railhand/prompts';

const CONFIG = { prompts: { pack: PACK_NAME }, skills: {} };

/** Writes a fake `gitleaks` that ends with the exit code. On Windows it is a `.cmd` file. */
async function writeFakeGitleaks(bin: string, exitCode: number): Promise<void> {
  if (process.platform === 'win32') {
    await writeFile(join(bin, 'gitleaks.cmd'), `@exit /b ${String(exitCode)}\r\n`);
    return;
  }
  const file = join(bin, 'gitleaks');
  await writeFile(file, `#!/bin/sh\nexit ${String(exitCode)}\n`);
  await chmod(file, 0o755);
}

/** A fake `gitleaks` that finds nothing, and the environment with it on `PATH`. */
async function fakeGitleaksEnv(t: Parameters<typeof tempDir>[0]): Promise<Record<string, string>> {
  const bin = await tempDir(t);
  await writeFakeGitleaks(bin, 0);
  return { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` };
}

/** Copies the real pack into `<plugins>/prompts` and builds the registry of the plugin loader. */
async function loadRealPack(t: Parameters<typeof tempDir>[0], change?: (dir: string) => Promise<void>): Promise<Registry> {
  const pluginsDir = await tempDir(t);
  const dir = join(pluginsDir, 'prompts');
  await mkdir(dir);
  for (const name of PACK_FILES) await cp(join(PACK, name), join(dir, name), { recursive: true });
  await change?.(dir);
  const loaded = await loadPlugins({ pluginsDir });
  assert.deepEqual(loaded.errors, []);
  const built = buildRegistry(loaded.plugins, CONFIG);
  assert.ok(built.ok, 'the registry of the real pack builds');
  return built.value;
}

async function edit(file: string, change: (text: string) => string): Promise<void> {
  await writeFile(file, change(await readFile(file, 'utf8')));
}

test('TC-2003 the engine boots with the real prompt pack: every core prompt, role and skill loads, checks pass and skills are copied', async (t) => {
  const env = await fakeGitleaksEnv(t);
  const registry = await loadRealPack(t);
  const workDir = await tempDir(t);
  const store = await bootPrompts(registry, CoreConfigSchema.parse({}), workDir, env);
  for (const id of CORE_PROMPT_IDS) assert.equal(store.get(id).id, id);
  assert.equal(store.get('write-spec').role, 'architect');
  const synced = await readdir(join(workDir, 'skills'));
  for (const name of ['bug-fix-test-first', 'code-smells', 'ears-criteria', 'test-review', 'test-seams', 'vertical-slices']) assert.ok(synced.includes(name), name);
});

test('TC-2003 a prompt that uses a variable that its front matter does not list stops the start with the prompt name', async (t) => {
  const env = await fakeGitleaksEnv(t);
  const registry = await loadRealPack(t, (dir) => edit(join(dir, 'prompts', 'spec', 'write-spec.md'), (text) => `${text}\nAlso read {{unlistedVariable}}.\n`));
  await assert.rejects(bootPrompts(registry, CoreConfigSchema.parse({}), await tempDir(t), env), /not valid[\s\S]*write-spec[\s\S]*unlistedVariable/);
});

test('TC-2003 a prompt with a skill that the pack does not have and a missing role stop the start', async (t) => {
  const env = await fakeGitleaksEnv(t);
  const noSkill = await loadRealPack(t, (dir) => rm(join(dir, 'skills', 'code-smells'), { recursive: true }));
  await assert.rejects(bootPrompts(noSkill, CoreConfigSchema.parse({}), await tempDir(t), env), /code-smells/);
  const noRole = await loadRealPack(t, (dir) => rm(join(dir, 'roles', 'developer.md')));
  await assert.rejects(bootPrompts(noRole, CoreConfigSchema.parse({}), await tempDir(t), env), /developer/);
});

test('TC-2003 a skill that fails the secret scan stops the start', async (t) => {
  const registry = await loadRealPack(t);
  const bin = await tempDir(t);
  await writeFakeGitleaks(bin, 3);
  await assert.rejects(bootPrompts(registry, CoreConfigSchema.parse({}), await tempDir(t), { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` }), /secret/);
});

test('TC-2003 each of the core prompts renders and runs through the unit runner with a fake agent', async (t) => {
  const env = await fakeGitleaksEnv(t);
  const registry = await loadRealPack(t);
  const workDir = await tempDir(t);
  const store = await bootPrompts(registry, CoreConfigSchema.parse({}), workDir, env);
  const agent = new ScriptedAgent([() => undefined]);
  const masker = new Masker();
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  const runner = new UnitRunner(agent, store, { clock, logger: createLogger({ clock, masker, stdout: false }), masker, config: CoreConfigSchema.parse({}), workDir, baseEnv: env });
  const variables = Object.fromEntries(KNOWN_VARIABLES.map((name) => [name, `value of ${name}`]));
  const baseDir = join(workDir, 'stories', 'TASK-0001');
  for (const id of CORE_PROMPT_IDS.filter((name) => name !== 'repair-result')) {
    const result = await runner.run({ storyKey: 'TASK-0001', promptId: id, round: 1, variables, baseDir });
    assert.ok(result.runDir.length > 0, id);
    const text = await readFile(join(result.runDir, 'prompt.md'), 'utf8');
    assert.doesNotMatch(text, /\{\{/, `${id} has no open placeholder`);
    for (const name of store.get(id).variables) assert.ok(text.includes(`value of ${name}`), `${id} uses ${name}`);
    assert.ok((await stat(result.runDir)).isDirectory());
  }
  assert.equal(agent.inputs.length, CORE_PROMPT_IDS.length - 1);
});

test('TC-2003 a result that does not fit the schema makes the runner use the real repair-result prompt', async (t) => {
  const env = await fakeGitleaksEnv(t);
  const workDir = await tempDir(t);
  const store = await bootPrompts(await loadRealPack(t), CoreConfigSchema.parse({}), workDir, env);
  const agent = new ScriptedAgent([writes('{"not":"a spec"}'), writes(JSON.stringify({ summary: 'done', changedFiles: [], notes: [] }))]);
  const masker = new Masker();
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  const runner = new UnitRunner(agent, store, { clock, logger: createLogger({ clock, masker, stdout: false }), masker, config: CoreConfigSchema.parse({}), workDir, baseEnv: env });
  const result = await runner.run({ storyKey: 'TASK-0001', promptId: 'implement-part', round: 1, variables: Object.fromEntries(KNOWN_VARIABLES.map((name) => [name, `value of ${name}`])), baseDir: join(workDir, 'stories', 'TASK-0001') });
  assert.equal(result.ok, true);
  assert.deepEqual(agent.inputs.map((input) => input.unit.promptId), ['implement-part', 'repair-result']);
  assert.match(await readFile(agent.inputs[1]?.promptFile ?? '', 'utf8'), /value of validationErrors|summary/);
});
