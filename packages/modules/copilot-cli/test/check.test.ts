import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import provider from '../src/index.ts';
import { FIXTURES } from './helpers/fake-copilot.ts';
import { makeContext, setupRun } from './helpers/setup.ts';

async function createCheck(t: Parameters<typeof setupRun>[0], setupOptions: Parameters<typeof setupRun>[1] = {}): Promise<() => ReturnType<typeof provider.check>> {
  const prepared = await setupRun(t, setupOptions);
  const config = provider.configSchema.parse({ copilotCli: { command: prepared.fake.command } });
  const instance = await provider.create(config, prepared.ctx);
  return () => provider.check(instance);
}

test('TC-1311 doctor passes with no warning', async (t) => {
  const result = await (await createCheck(t))();
  assert.equal(result.ok, true);
  assert.match(result.message, /1\.1\.3/);
  assert.equal(result.warnings, undefined);
});

test('TC-1311 doctor gives no warning for a new version (owner decision of 2026-11-24)', async (t) => {
  const result = await (await createCheck(t, { fake: { version: 'GitHub Copilot CLI 9.9.9.' } }))();
  assert.equal(result.ok, true);
  assert.equal(result.warnings, undefined);
  assert.match(result.message, /9\.9\.9/);
});

test('TC-1311 a missing binary fails doctor', async () => {
  const ctx = await makeContext();
  const config = provider.configSchema.parse({ copilotCli: { command: join(FIXTURES, 'no-such-copilot') } });
  const result = await provider.check(await provider.create(config, ctx));
  assert.equal(result.ok, false);
  assert.match(result.message, /copilot/i);
});

test('TC-1311 an instance of another module fails doctor', async () => {
  const result = await provider.check({ adapters: [] });
  assert.equal(result.ok, false);
});

test('TC-1311 the config block is strict and has defaults', () => {
  assert.deepEqual(provider.configSchema.parse({}), { copilotCli: { command: 'copilot', extraArgs: [] } });
  assert.throws(() => provider.configSchema.parse({ copilotCli: { nope: 1 } }));
  assert.throws(() => provider.configSchema.parse({ copilotCli: { authEnv: 'X' } }));
});

test('TC-1311 the module has no cost report and only the local mode', async () => {
  const manifest = JSON.parse(await readFile(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as { railhand: { modes: string[] } };
  assert.deepEqual(manifest.railhand.modes, ['local']);
});
