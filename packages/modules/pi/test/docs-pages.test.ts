import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { testModuleContext } from '@railhand/core-testkit';
import provider, { PiConfigSchema } from '../src/index.ts';

// The user pages of the module must agree with the code.

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const GUIDE = '../../core-engine/docs/guide';

function page(path: string): Promise<string> {
  return readFile(join(packageDir, path), 'utf8');
}

/** The first line of a page that starts with `start`. */
async function line(path: string, start: string): Promise<string> {
  const found = (await page(path)).split('\n').find((entry) => entry.startsWith(start));
  assert.ok(found !== undefined, `${path} has a line that starts with ${start}`);
  return found;
}

const localModel = { provider: 'splash', baseUrl: 'http://127.0.0.1:8000' } as const;

test('TC-1343 service mode needs no key only when every role is local, and the pages say so', async () => {
  const config = PiConfigSchema.parse({ pi: {} });
  const ctx = await testModuleContext({ mode: 'service', moduleId: 'pi' });
  await provider.create(config, { ...ctx, localModel });
  await assert.rejects(provider.create(config, { ...ctx, localModel: { ...localModel, roles: ['developer'] } }), { message: /pi\.authEnv is required in mode service/ });

  assert.match(await line('docs/configuration.md', '| `service` |'), /`pi\.authEnv` and `pi\.provider` are required, for the cloud roles/);
  for (const [path, start] of [
    ['docs/configuration.md', '| `pi.authEnv` |'],
    ['docs/overview.md', '| `service` |'],
    ['docs/troubleshooting.md', '| `pi.authEnv` is missing |'],
    ['README.md', 'In `local` mode you can omit the `pi` block.'],
    ['README.md', '  # authEnv:'],
  ] as const) {
    assert.match(await line(path, start), /every role|`localModel` without `roles`/, `${path}: ${start}`);
  }
});

test('TC-1342 the troubleshooting page says that a stopped server is transient and where the key of a local run is', async () => {
  const path = 'docs/troubleshooting.md';
  assert.doesNotMatch(await page(path), /the kind is not `transient`/);
  assert.match(await line(path, '| Local server is stopped or restarts |'), /`railhand resume <key>`/);
  assert.match(await line(path, '| Login problem |'), /`localModel\.apiKeyEnv`/);
});

test('TC-2310 the rule about localModel and the DeepSeek API is written on one page, and the other pages link to it', async () => {
  const anchor = 'configuration.md#localmodel-is-not-the-deepseek-cloud-path';
  assert.match(await page('docs/configuration.md'), /\n### localModel is not the DeepSeek cloud path\n/);
  for (const path of ['docs/overview.md', 'docs/how-it-works.md', 'docs/troubleshooting.md', `${GUIDE}/local-model.md`]) {
    const text = await page(path);
    assert.ok(text.includes(anchor), `${path} links to the rule`);
    assert.doesNotMatch(text, /OpenAI-compatible or Anthropic-compatible API/, `${path} does not copy the rule`);
  }
  const rule = 'In `service` and `github-actions` modes without a local model';
  assert.ok(!(await page('docs/configuration.md')).includes(rule), 'the table of the modes is the only place');
});

test('the isolation rule of how-it-works says when the settings of the user apply', async () => {
  assert.match(await line('docs/how-it-works.md', '- **Isolation.**'), /`pi\.authEnv`/);
});
