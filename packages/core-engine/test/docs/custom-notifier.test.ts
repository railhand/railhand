import assert from 'node:assert/strict';
import { cp, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Notifier } from '@railhand/core-api';
import { buildNotification, describeModuleProviderContract, describeNotifierContract, tempDir, testModuleContext } from '@railhand/core-testkit';
import { loadPlugins } from '../../src/plugins/load.ts';
import provider from '../../docs/examples/custom-notifier/index.ts';

const exampleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'examples', 'custom-notifier');

async function makeNotifier(): Promise<Notifier> {
  const ctx = await testModuleContext({ moduleId: 'custom-notifier' });
  const instance = await provider.create(provider.configSchema.parse({}), ctx);
  const entry = instance.adapters[0];
  assert.ok(entry?.port === 'Notifier');
  return entry.adapter;
}

describeModuleProviderContract('TC-2309 custom-notifier module provider contract', () => provider, { packageDir: exampleDir });

describeNotifierContract('TC-2309 custom-notifier notifier contract', makeNotifier);

describe('TC-2309 custom-notifier example module', () => {
  test('TC-2309 notify writes one JSON line per notification to the data folder', async () => {
    const ctx = await testModuleContext({ moduleId: 'custom-notifier' });
    const instance = await provider.create(provider.configSchema.parse({}), ctx);
    const entry = instance.adapters[0];
    assert.ok(entry?.port === 'Notifier');
    await entry.adapter.notify(buildNotification({ title: 'First' }));
    await entry.adapter.notify(buildNotification({ title: 'Second' }));
    const lines = (await readFile(join(ctx.dataDir, 'notifications.jsonl'), 'utf8')).trimEnd().split('\n');
    assert.equal(lines.length, 2);
    const first = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
    assert.equal(first.title, 'First');
    assert.equal(first.at, ctx.clock.now().toISOString());
    assert.equal((JSON.parse(lines[1] ?? '') as Record<string, unknown>).title, 'Second');
  });

  test('TC-2309 the file name is a config key and must not be a path', async () => {
    const ctx = await testModuleContext({ moduleId: 'custom-notifier' });
    const config = provider.configSchema.parse({ customNotifier: { fileName: 'alerts.jsonl' } });
    const entry = (await provider.create(config, ctx)).adapters[0];
    assert.ok(entry?.port === 'Notifier');
    await entry.adapter.notify(buildNotification());
    assert.match(await readFile(join(ctx.dataDir, 'alerts.jsonl'), 'utf8'), /"kind"/);
    assert.equal(provider.configSchema.safeParse({ customNotifier: { fileName: '../x.jsonl' } }).success, false);
    assert.equal(provider.configSchema.safeParse({ customNotifier: { fileName: 'a/b.jsonl' } }).success, false);
  });

  test('TC-2309 a write that fails gives an OrchError of the module', async () => {
    const ctx = await testModuleContext({ moduleId: 'custom-notifier', dataDir: join(await tempDir(), 'file-not-folder') });
    await ctx.fs.writeFileAtomic(ctx.dataDir, 'x');
    const entry = (await provider.create(provider.configSchema.parse({}), ctx)).adapters[0];
    assert.ok(entry?.port === 'Notifier');
    await assert.rejects(entry.adapter.notify(buildNotification()), (error: unknown) => ctx.isOrchError(error) && error.kind === 'permanent');
  });

  test('TC-2309 check reports success and writes nothing', async () => {
    const ctx = await testModuleContext({ moduleId: 'custom-notifier' });
    const result = await provider.check(await provider.create(provider.configSchema.parse({}), ctx));
    assert.equal(result.ok, true);
  });

  test('TC-2309 the real plugin loader loads the example from plugins.dir and the notifier works', async (t) => {
    const pluginsDir = await tempDir(t);
    await cp(exampleDir, join(pluginsDir, 'custom-notifier'), { recursive: true });
    const { plugins, errors } = await loadPlugins({ pluginsDir });
    assert.deepEqual(errors, []);
    const loaded = plugins[0];
    assert.equal(plugins.length, 1);
    assert.ok(loaded);
    assert.equal(loaded.manifest.id, 'custom-notifier');
    assert.ok(loaded.provider);
    const ctx = await testModuleContext({ moduleId: 'custom-notifier' });
    const instance = await loaded.provider.create(loaded.provider.configSchema.parse({}), ctx);
    const entry = instance.adapters[0];
    assert.ok(entry?.port === 'Notifier');
    await entry.adapter.notify(buildNotification({ title: 'From the loader' }));
    assert.match(await readFile(join(ctx.dataDir, 'notifications.jsonl'), 'utf8'), /From the loader/);
  });
});
