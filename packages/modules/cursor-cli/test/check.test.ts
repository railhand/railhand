import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import provider from '../src/index.ts';
import { FIXTURES } from './helpers/fake-cursor.ts';
import { makeContext, setupRun } from './helpers/setup.ts';

/** The warning of a config without `cursorCli.authEnv` (AC-1303.23). */
const STORED_LOGIN = /^The runs use your stored login of Cursor/;

async function check(t: Parameters<typeof setupRun>[0], config: Record<string, unknown>, setup: Parameters<typeof setupRun>[1] = {}): ReturnType<typeof provider.check> {
  const prepared = await setupRun(t, setup);
  const parsed = provider.configSchema.parse({ cursorCli: { command: prepared.fake.command, ...config } });
  return provider.check(await provider.create(parsed, prepared.ctx));
}

test('TC-1311 a version passes with the warning of the stored login only', async (t) => {
  const result = await check(t, {});
  assert.equal(result.ok, true);
  assert.equal(result.warnings?.length, 1);
  assert.match(result.warnings[0] ?? '', STORED_LOGIN);
  assert.match(result.message, /2025\.10\.02-handwritten/);
});

test('TC-1311 a new version gives no version warning (owner decision of 2026-11-24)', async (t) => {
  const result = await check(t, {}, { fake: { version: '2030.01.01-abc' } });
  assert.equal(result.ok, true);
  assert.equal(result.warnings?.length, 1);
  assert.match(result.warnings[0] ?? '', STORED_LOGIN);
  assert.match(result.message, /2030\.01\.01-abc/);
});

test('TC-1311 a missing program fails the check and names both program names', async () => {
  const ctx = await makeContext();
  const config = provider.configSchema.parse({ cursorCli: { command: join(FIXTURES, 'no-such-agent') } });
  const result = await provider.check(await provider.create(config, ctx));
  assert.equal(result.ok, false);
  assert.match(result.message, /cursor-agent/);
});

test('TC-1311 a failing --version fails the check', async (t) => {
  const result = await check(t, {}, { fake: { versionExitCode: 4 } });
  assert.equal(result.ok, false);
  assert.match(result.message, /exit code 4/);
});

test('TC-1311 without agent the check finds cursor-agent through the default command', async (t) => {
  const prepared = await setupRun(t, { fake: { name: 'cursor-agent' } });
  const bin = dirname(prepared.fake.command);
  const base = await makeContext();
  const ctx = { ...base, exec: (cmd: string, args: string[], options = {}) => base.exec(cmd, args, { ...options, env: { PATH: bin } }) };
  const instance = await provider.create(provider.configSchema.parse({}), ctx);
  const result = await provider.check(instance);
  assert.equal(result.ok, true);
  assert.match(result.message, /program cursor-agent/);
});

test('TC-1311 the config block is strict and has defaults', () => {
  assert.deepEqual(provider.configSchema.parse({}), { cursorCli: { command: 'agent' } });
  assert.throws(() => provider.configSchema.parse({ cursorCli: { nope: 1 } }));
});

test('TC-1311 an instance of another module has no check', async () => {
  const result = await provider.check({ adapters: [] });
  assert.equal(result.ok, false);
});

test('TC-1316 a flag that the help of the CLI does not list is a warning', async (t) => {
  const result = await check(t, { extraArgs: ['--brand-new'] }, { fake: { helpWithout: ['--model'], version: '2030.01.01-abc' } });
  assert.equal(result.ok, true);
  assert.equal(result.warnings?.length, 2);
  assert.match(result.warnings[1] ?? '', /--model, --brand-new/);
});

test('TC-1316 a CLI that lists every flag gives no flag warning', async (t) => {
  const result = await check(t, {});
  assert.equal(result.warnings?.length, 1);
  assert.match(result.warnings[0] ?? '', STORED_LOGIN);
});

test('TC-1316 a missing program gives the problem and no flag warning', async () => {
  const ctx = await makeContext();
  const config = provider.configSchema.parse({ cursorCli: { command: join(FIXTURES, 'no-such-agent') } });
  const result = await provider.check(await provider.create(config, ctx));
  assert.equal(result.ok, false);
  assert.equal(result.warnings, undefined);
});
