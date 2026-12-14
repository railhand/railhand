import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectOrchError } from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { setupRun, TARGET } from './helpers/setup.ts';

async function create(t: Parameters<typeof setupRun>[0], block: Record<string, unknown>, setup: Parameters<typeof setupRun>[1] = {}) {
  const prepared = await setupRun(t, setup);
  const config = provider.configSchema.parse({ pi: { command: prepared.fake.command, ...block } });
  return { prepared, config, make: () => provider.create(config, prepared.ctx) };
}

test('TC-1328 service mode without authEnv is refused with a text that names pi.authEnv', async (t) => {
  const { make } = await create(t, {}, { mode: 'service' });
  const error = await expectOrchError(make);
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /pi\.authEnv/);
});

test('TC-1328 service mode with authEnv and without provider is refused with a text that names pi.provider', async (t) => {
  const { make } = await create(t, { authEnv: 'ANTHROPIC_API_KEY' }, { mode: 'github-actions' });
  assert.match((await expectOrchError(make)).message, /pi\.provider/);
});

test('TC-1328 service mode with a local model in the context passes without authEnv', async (t) => {
  const { make } = await create(t, {}, { mode: 'service', contextLocalModel: { provider: 'splash', baseUrl: TARGET.baseUrl } });
  const instance = await make();
  assert.equal(instance.adapters[0]?.port, 'AgentRunner');
});

test('TC-1328 local mode with authEnv and without provider is refused with a text that names pi.provider', async (t) => {
  const { make } = await create(t, { authEnv: 'ANTHROPIC_API_KEY' });
  assert.match((await expectOrchError(make)).message, /pi\.provider/);
});

test('TC-1328 an empty authEnv variable fails the check, and a set one passes', async (t) => {
  const empty = await create(t, { authEnv: 'ANTHROPIC_API_KEY', provider: 'anthropic' }, { secrets: { ANTHROPIC_API_KEY: '' } });
  const failed = await provider.check(await empty.make());
  assert.equal(failed.ok, false);
  assert.match(failed.message, /ANTHROPIC_API_KEY/);
  const set = await create(t, { authEnv: 'ANTHROPIC_API_KEY', provider: 'anthropic' }, { secrets: { ANTHROPIC_API_KEY: 'sk-test' } });
  const passed = await provider.check(await set.make());
  assert.equal(passed.ok, true, passed.message);
});

test('TC-1328 a new version of pi gives no version warning', async (t) => {
  const { make, prepared } = await create(t, {}, { fake: { version: '9.9.9' } });
  const result = await provider.check(await make());
  assert.equal(result.ok, true);
  assert.equal(result.message, 'pi 9.9.9 is ready');
  assert.equal(result.warnings, undefined);
  assert.ok(prepared.fake.command.length > 0);
});

test('TC-1334 a help text without --offline gives one warning that names the flag, and ok stays true', async (t) => {
  const { make } = await create(t, {}, { fake: { helpWithout: ['--offline'] } });
  const result = await provider.check(await make());
  assert.equal(result.ok, true);
  const warnings = result.warnings ?? [];
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? '', /--offline/);
});

test('TC-1334 a flag of extraArgs that the help does not list is named too, and an unreadable help gives no warning', async (t) => {
  const { make } = await create(t, { extraArgs: ['--unknown-flag'] });
  const result = await provider.check(await make());
  assert.match(result.warnings?.[0] ?? '', /--unknown-flag/);
  const broken = await create(t, {}, { fake: { helpExitCode: 2 } });
  assert.equal((await provider.check(await broken.make())).warnings, undefined);
});

test('TC-1334 a missing binary fails the check, and an instance of another module is refused', async (t) => {
  const { make } = await create(t, { command: '/no/such/pi' });
  const result = await provider.check(await make());
  assert.equal(result.ok, false);
  assert.match(result.message, /pi/);
  assert.equal((await provider.check({ adapters: [] })).ok, false);
});
