import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ModuleInstance } from '@railhand/core-api';
import { buildNotification, describeModuleProviderContract } from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { createDesktopNotifier } from '../src/notifier.ts';
import { fakeExecContext, firstCall, OK } from './helpers.ts';

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));

describeModuleProviderContract('desktop module provider contract', () => provider, { packageDir });

const MISSING = new Error('spawn ENOENT');

describe('desktop module provider', () => {
  test('FR-1602 create gives one Notifier adapter with the ID desktop', async () => {
    const { ctx } = await fakeExecContext();
    const instance = await provider.create({}, ctx);
    assert.equal(instance.adapters.length, 1);
    const [entry] = instance.adapters;
    assert.ok(entry);
    assert.equal(entry.port, 'Notifier');
    assert.equal(entry.id, 'desktop');
    assert.equal(entry.adapter.id, 'desktop');
  });

  test('FR-1602 the provider notifier uses the exec of the context and shows no real notification', async () => {
    const { ctx, calls } = await fakeExecContext();
    const instance = await provider.create({}, ctx);
    const [entry] = instance.adapters;
    assert.ok(entry?.port === 'Notifier');
    await entry.adapter.notify(buildNotification());
    assert.equal(calls.length, 1);
  });

  test('TC-1605 check warns and passes when notify-send is missing', async () => {
    const { ctx, calls } = await fakeExecContext(() => MISSING);
    const instance: ModuleInstance = {
      adapters: [{ port: 'Notifier', id: 'desktop', adapter: createDesktopNotifier({ ctx, platform: 'linux', env: {} }) }],
    };
    const result = await provider.check(instance);
    assert.equal(result.ok, true);
    const warnings = result.warnings ?? [];
    assert.equal(warnings.length, 1);
    assert.match(warnings.join(), /notify-send/);
    assert.match(warnings.join(), /console/);
    assert.equal(firstCall(calls).command, 'notify-send');
  });

  test('TC-1605 check also warns when the tool exits with an error code', async () => {
    const { ctx } = await fakeExecContext(() => ({ exitCode: 127, stdout: '', stderr: '', timedOut: false }));
    const instance: ModuleInstance = {
      adapters: [{ port: 'Notifier', id: 'desktop', adapter: createDesktopNotifier({ ctx, platform: 'darwin', env: {} }) }],
    };
    const result = await provider.check(instance);
    assert.equal(result.ok, true);
    assert.match(result.warnings?.[0] ?? '', /osascript/);
  });

  test('TC-1605 check has no warning when the tool works and does not show a notification', async () => {
    for (const [platform, command] of [['linux', 'notify-send'], ['darwin', 'osascript'], ['win32', 'powershell.exe']] as const) {
      const { ctx, calls } = await fakeExecContext(() => OK);
      const instance: ModuleInstance = {
        adapters: [{ port: 'Notifier', id: 'desktop', adapter: createDesktopNotifier({ ctx, platform, env: {} }) }],
      };
      const result = await provider.check(instance);
      assert.equal(result.ok, true);
      assert.equal(result.warnings, undefined);
      const call = firstCall(calls);
      assert.equal(call.command, command);
      assert.ok(!call.args.some((arg) => arg.includes('display notification') || arg.includes('Toast')));
    }
  });

  test('TC-1605 check passes with a warning when the instance has no desktop notifier', async () => {
    const result = await provider.check({ adapters: [] });
    assert.equal(result.ok, true);
    assert.equal(result.warnings?.length, 1);
  });

  test('FR-1602 the config schema is an empty strict object', () => {
    assert.equal(provider.configSchema.safeParse({}).success, true);
    assert.equal(provider.configSchema.safeParse({ extra: 1 }).success, false);
  });
});
