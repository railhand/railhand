import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LocalModelRef } from '@railhand/core-api';
import { tempDir, testModuleContext } from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { installFakePi } from './helpers/fake-pi.ts';

const SECRET = 'sk-secret-of-the-user';
const SERVER: LocalModelRef = { provider: 'splash', baseUrl: 'http://127.0.0.1:8000' };

interface Setup {
  /** The files of the `.pi/agent` folder in the temp home folder. */
  files?: Record<string, string>;
  /** Keys of the `pi` block besides `command`. */
  block?: Record<string, string>;
  localModel?: LocalModelRef;
}

/** Runs the check of the module with a temp home folder. The home folder of the person who runs the test is never used. */
async function check(t: TestContext, setup: Setup = {}) {
  const home = await tempDir(t);
  const folder = join(home, '.pi', 'agent');
  await mkdir(folder, { recursive: true });
  for (const [name, text] of Object.entries(setup.files ?? {})) await writeFile(join(folder, name), text);
  const fake = await installFakePi(join(home, 'bin'));
  const base = await testModuleContext({ moduleId: 'pi', home, dataDir: join(home, 'data'), secrets: { ANTHROPIC_API_KEY: 'key' } });
  const ctx = setup.localModel === undefined ? base : { ...base, localModel: setup.localModel };
  const config = provider.configSchema.parse({ pi: { command: fake.command, ...setup.block } });
  const result = await provider.check(await provider.create(config, ctx));
  return { result, warnings: result.warnings ?? [], logs: base.logs, folder, ctx, config };
}

const settings = (value: unknown): Record<string, string> => ({ 'settings.json': JSON.stringify(value) });

for (const keys of [['shellPath'], ['shellCommandPrefix'], ['shellPath', 'shellCommandPrefix']]) {
  test(`TC-1367 settings.json with ${keys.join(' and ')} gives one warning that names only these keys`, async (t) => {
    const { result, warnings } = await check(t, { files: settings(Object.fromEntries(keys.map((key) => [key, 'value']))) });
    assert.equal(result.ok, true, result.message);
    assert.equal(warnings.length, 1);
    const text = warnings[0] ?? '';
    assert.match(text, new RegExp(`~/\\.pi/agent/settings\\.json sets ${keys.join(' and ')}\\.`));
    assert.match(text, /agent\.loadUserSettings/);
    assert.match(text, /pi\.authEnv/);
  });
}

test('TC-1367 no settings.json, or one without the two keys, gives no warning', async (t) => {
  assert.deepEqual((await check(t)).warnings, []);
  assert.deepEqual((await check(t, { files: settings({ defaultModel: 'm', theme: 'dark' }) })).warnings, []);
});

test('TC-1367 a local model for only some roles still warns, because the other runs use the folder of the user', async (t) => {
  const { warnings } = await check(t, { files: settings({ shellPath: '/bin/zsh' }), localModel: { ...SERVER, roles: ['developer'] } });
  assert.match(warnings[0] ?? '', /shellPath/);
});

test('TC-1368 with pi.authEnv, or with a local model for every role, the file is not read and there is no warning', async (t) => {
  // A file that is read would give a warning, also when it is not valid JSON.
  for (const files of [settings({ shellPath: '/bin/zsh' }), { 'settings.json': '{' }]) {
    assert.deepEqual((await check(t, { files, block: { authEnv: 'ANTHROPIC_API_KEY', provider: 'anthropic' } })).warnings, []);
    assert.deepEqual((await check(t, { files, localModel: SERVER })).warnings, []);
  }
});

test('TC-1369 no value of settings.json or auth.json is in the result or in the log', async (t) => {
  const { result, logs } = await check(t, {
    files: { ...settings({ shellPath: SECRET, shellCommandPrefix: `export KEY=${SECRET}`, apiKey: SECRET }), 'auth.json': JSON.stringify({ anthropic: { access: SECRET } }) },
  });
  assert.equal(result.warnings?.length, 1);
  assert.doesNotMatch(JSON.stringify([result, logs]), new RegExp(`${SECRET}|apiKey`));
});

test('TC-1369 a file that is not a JSON object gives one warning without its text or the text of the parser', async (t) => {
  // The error of `JSON.parse` quotes the text, so the module must not pass it on.
  for (const text of [`{"apiKey": ${SECRET}}`, `["${SECRET}"]`, `"${SECRET}"`]) {
    const { result, warnings, logs } = await check(t, { files: { 'settings.json': text } });
    assert.equal(result.ok, true);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? '', /Cannot read ~\/\.pi\/agent\/settings\.json/);
    assert.doesNotMatch(JSON.stringify([result, logs]), /sk-secret|apiKey/);
  }
});

test('TC-1369 a settings.json that cannot be read gives the same warning', async (t) => {
  const { folder, ctx, config } = await check(t);
  // A folder in place of the file: reading it fails on every system.
  await mkdir(join(folder, 'settings.json'));
  const result = await provider.check(await provider.create(config, ctx));
  assert.equal(result.ok, true);
  assert.match(result.warnings?.[0] ?? '', /Cannot read/);
});
