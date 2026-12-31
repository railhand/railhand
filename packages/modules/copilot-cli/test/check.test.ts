import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expectOrchError, tempDir } from '@railhand/core-testkit';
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

test('TC-1311 a version call that fails makes doctor fail and version() throw a permanent error', async (t) => {
  const result = await (await createCheck(t, { fake: { versionExitCode: 3 } }))();
  assert.equal(result.ok, false);
  assert.match(result.message, /--version" failed with exit code 3/);
  const setup = await setupRun(t, { fake: { versionExitCode: 3 } });
  const error = await expectOrchError(() => setup.runner.version());
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /exit code 3/);
});

test('TC-1311 the module has only the local mode', async () => {
  const manifest = JSON.parse(await readFile(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as { railhand: { modes: string[] } };
  assert.deepEqual(manifest.railhand.modes, ['local']);
});

test('TC-1316 a flag that the CLI does not know is a warning, and a version number is not', async (t) => {
  const result = await (await createCheck(t, { fake: { unknownFlags: ['--reasoning-effort', '--no-ask-user'], version: 'GitHub Copilot CLI 9.9.9.' } }))();
  assert.equal(result.ok, true);
  assert.equal(result.warnings?.length, 1);
  assert.match(result.warnings[0] ?? '', /--no-ask-user, --reasoning-effort|--reasoning-effort, --no-ask-user/);
});

test('TC-1316 a CLI that knows every flag gives no warning, and the probes use no prompt', async (t) => {
  const probesTo = join(await tempDir(t), 'probes.txt');
  const result = await (await createCheck(t, { fake: { probesTo } }))();
  assert.equal(result.warnings, undefined);
  const flags = (await readFile(probesTo, 'utf8')).trim().split('\n');
  for (const flag of ['-p', '--add-dir', '--output-format', '--no-ask-user', '--allow-all-tools', '--deny-tool', '--allow-tool', '--model', '--reasoning-effort']) {
    assert.ok(flags.includes(flag), `the flag ${flag} is probed`);
  }
  assert.ok(flags.every((flag) => flag.startsWith('-')), 'a probe never has a prompt');
});

test('TC-1316 a missing binary gives the problem and no flag warning', async () => {
  const ctx = await makeContext();
  const config = provider.configSchema.parse({ copilotCli: { command: join(FIXTURES, 'no-such-copilot') } });
  const result = await provider.check(await provider.create(config, ctx));
  assert.equal(result.ok, false);
  assert.equal(result.warnings, undefined);
});

test('TC-1316 the check also asks about the isolation flags of a run and of a review request', async (t) => {
  const probesTo = join(await tempDir(t), 'probes.txt');
  await (await createCheck(t, { fake: { probesTo } }))();
  const flags = (await readFile(probesTo, 'utf8')).trim().split('\n');
  for (const flag of ['--disable-builtin-mcps', '--excluded-tools', '--no-custom-instructions']) assert.ok(flags.includes(flag), `the flag ${flag} is probed`);
});
