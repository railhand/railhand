import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../../src/config/load.ts';
import { formatConfigErrors, type ConfigError, type LoadedConfig, type Result } from '../../src/config/types.ts';
import { input, withFile } from '../config/helpers.ts';

function value(result: Result<LoadedConfig, ConfigError[]>): LoadedConfig {
  assert.ok(result.ok, result.ok ? '' : formatConfigErrors(result.error));
  return result.value;
}

function failure(result: Result<LoadedConfig, ConfigError[]>): ConfigError[] {
  assert.ok(!result.ok, 'the load should have failed');
  return result.error;
}

const SPLASH = 'localModel:\n  provider: splash\n';

test('TC-251 a splash block gets the default baseUrl and maxOutputTokens, and no block gives undefined', () => {
  const loaded = value(loadConfig(withFile(SPLASH)));
  const { localModel } = loaded.config;
  assert.ok(localModel);
  assert.equal(localModel.provider, 'splash');
  assert.equal(localModel.baseUrl, 'http://127.0.0.1:8000');
  assert.equal(localModel.maxOutputTokens, 32768);
  assert.equal(value(loadConfig(input())).config.localModel, undefined);
});

interface Bad {
  name: string;
  yaml: string;
  env?: Record<string, string>;
  key: string;
  source: RegExp;
  message?: RegExp;
}

const FILE = /^file:\/c\.yaml$/;
const bad = (name: string, block: string, key: string, message?: RegExp): Bad => ({
  name,
  yaml: `localModel:\n${block}`,
  key,
  source: FILE,
  ...(message === undefined ? {} : { message }),
});

const INVALID: Bad[] = [
  bad('provider ollama', '  provider: ollama\n', 'localModel.provider'),
  bad('scheme ftp', '  provider: splash\n  baseUrl: ftp://x\n', 'localModel.baseUrl'),
  bad('user and password', '  provider: splash\n  baseUrl: http://u:p@127.0.0.1:8000\n', 'localModel.baseUrl'),
  bad('ends with /v1', '  provider: splash\n  baseUrl: http://127.0.0.1:8000/v1\n', 'localModel.baseUrl', /Write localModel\.baseUrl without \/v1/),
  bad('query', '  provider: splash\n  baseUrl: http://127.0.0.1:8000?x=1\n', 'localModel.baseUrl'),
  bad('no baseUrl for openai-compatible', '  provider: openai-compatible\n', 'localModel.baseUrl'),
  bad('key as value', '  provider: splash\n  apiKeyEnv: sk-abc\n', 'localModel.apiKeyEnv'),
  bad('contextWindow 0', '  provider: splash\n  contextWindow: 0\n', 'localModel.contextWindow'),
  bad('maxOutputTokens 1.5', '  provider: splash\n  maxOutputTokens: 1.5\n', 'localModel.maxOutputTokens'),
  bad('empty modalities', '  provider: splash\n  inputModalities: []\n', 'localModel.inputModalities'),
  bad('only image', '  provider: splash\n  inputModalities: [image]\n', 'localModel.inputModalities'),
  bad('audio', '  provider: splash\n  inputModalities: [text, audio]\n', 'localModel.inputModalities'),
  {
    name: 'key from the environment',
    yaml: SPLASH,
    env: { RAILHAND__LOCAL_MODEL__API_KEY_ENV: 'sk-abc' },
    key: 'localModel.apiKeyEnv',
    source: /^env:RAILHAND__LOCAL_MODEL__API_KEY_ENV$/,
  },
  {
    name: 'ends with /v1 below a prefix',
    yaml: 'localModel:\n  provider: splash\n  baseUrl: http://127.0.0.1:8000/proxy/v1\n',
    key: 'localModel.baseUrl',
    source: FILE,
    message: /Write localModel\.baseUrl without \/v1/,
  },
];

for (const item of INVALID) {
  test(`TC-252 ${item.name} is refused with the key and the source, without the value`, () => {
    const errors = failure(loadConfig(withFile(item.yaml, item.env ?? {})));
    const found = errors.find((error) => error.path === item.key || error.path.startsWith(`${item.key}[`));
    assert.ok(found, `no error for ${item.key}: ${formatConfigErrors(errors)}`);
    assert.match(found.source ?? '', item.source);
    if (item.message !== undefined) assert.match(found.message, item.message);
    const text = formatConfigErrors(errors);
    for (const secret of ['sk-abc', 'u:p', 'ftp://x', 'ollama', 'audio']) assert.ok(!text.includes(secret), `the text holds ${secret}`);
  });
}

test('TC-252 a trailing slash is removed and a path prefix is kept', () => {
  const plain = value(loadConfig(withFile('localModel:\n  provider: splash\n  baseUrl: http://127.0.0.1:8000/\n')));
  assert.equal(plain.config.localModel?.baseUrl, 'http://127.0.0.1:8000');
  const prefix = value(loadConfig(withFile('localModel:\n  provider: splash\n  baseUrl: http://127.0.0.1:8000/proxy/\n')));
  assert.equal(prefix.config.localModel?.baseUrl, 'http://127.0.0.1:8000/proxy');
});

test('TC-253 the block is refused in the mode github-actions at step 4 and allowed in service and local', () => {
  const errors = failure(loadConfig(withFile(`mode: github-actions\n${SPLASH}`)));
  const [first] = errors;
  assert.ok(first);
  assert.equal(first.step, 4);
  assert.match(first.message, /^localModel is not allowed in mode github-actions\. A GitHub runner has no local model server\. Remove the block or use mode local or service$/);
  assert.equal(value(loadConfig(withFile(`mode: service\n${SPLASH}`))).config.localModel?.provider, 'splash');
  assert.equal(value(loadConfig(withFile(`mode: local\n${SPLASH}`))).config.localModel?.provider, 'splash');
});

test('TC-254 the keys are settable with RAILHAND__LOCAL_MODEL__<KEY> and show the source env', () => {
  const env = { RAILHAND__LOCAL_MODEL__PROVIDER: 'splash', RAILHAND__LOCAL_MODEL__BASE_URL: 'http://127.0.0.1:9000' };
  const loaded = value(loadConfig(input({}, env)));
  assert.equal(loaded.config.localModel?.baseUrl, 'http://127.0.0.1:9000');
  assert.equal(loaded.lines.find((line) => line.path === 'localModel.provider')?.source, 'env:RAILHAND__LOCAL_MODEL__PROVIDER');
  assert.equal(loaded.lines.find((line) => line.path === 'localModel.baseUrl')?.source, 'env:RAILHAND__LOCAL_MODEL__BASE_URL');
});

test('TC-276 localModel.roles accepts a non-empty list of role IDs and rejects an empty list', () => {
  const loaded = value(loadConfig(withFile('localModel:\n  provider: splash\n  roles: [developer]\n')));
  assert.deepEqual(loaded.config.localModel?.roles, ['developer']);
  const errors = failure(loadConfig(withFile('localModel:\n  provider: splash\n  roles: []\n')));
  assert.ok(errors.some((error) => error.path === 'localModel.roles'));
});
