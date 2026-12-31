import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildNotification, describeModuleProviderContract, startFakeHttp } from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { HOOK_PATH, hookUrl, slackContext } from './helpers.ts';

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));

describeModuleProviderContract('slack-webhook module provider contract', () => provider, {
  packageDir,
  validConfig: { slackWebhook: { webhooks: { default: 'SLACK_WEBHOOK_URL' } } },
});

describe('slack-webhook module provider', () => {
  test('FR-1603 create gives one Notifier adapter with the ID slack-webhook', async () => {
    const ctx = await slackContext({});
    const instance = await provider.create(provider.configSchema.parse({}), ctx);
    assert.equal(instance.adapters.length, 1);
    const [entry] = instance.adapters;
    assert.ok(entry);
    assert.equal(entry.port, 'Notifier');
    assert.equal(entry.id, 'slack-webhook');
    assert.equal(entry.adapter.id, 'slack-webhook');
  });

  test('FR-1603 the config block is optional and the map has no entry by default', () => {
    assert.deepEqual(provider.configSchema.parse({}), { slackWebhook: { webhooks: {} } });
    assert.deepEqual(provider.configSchema.parse({ slackWebhook: {} }), { slackWebhook: { webhooks: {} } });
  });

  test('FR-203 the config accepts variable names only, never a URL', () => {
    const bad = provider.configSchema.safeParse({ slackWebhook: { webhooks: { default: 'https://hooks.slack.com/services/T0/B0/X' } } });
    assert.equal(bad.success, false);
    const lower = provider.configSchema.safeParse({ slackWebhook: { webhooks: { default: 'slack_url' } } });
    assert.equal(lower.success, false);
    const emptyKey = provider.configSchema.safeParse({ slackWebhook: { webhooks: { '': 'SLACK_URL' } } });
    assert.equal(emptyKey.success, false);
    const unknown = provider.configSchema.safeParse({ slackWebhook: { webhooks: {}, url: 'x' } });
    assert.equal(unknown.success, false);
  });

  test('FR-1603 the provider notifier posts to the webhook of the config', async (t) => {
    const server = await startFakeHttp([{ method: 'POST', path: HOOK_PATH, body: 'ok' }], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const config = provider.configSchema.parse({ slackWebhook: { webhooks: { default: 'SLACK_DEFAULT' } } });
    const instance = await provider.create(config, ctx);
    const [entry] = instance.adapters;
    assert.ok(entry?.port === 'Notifier');
    await entry.adapter.notify(buildNotification());
    assert.equal(server.requestsTo('POST', HOOK_PATH).length, 1);
  });

});

describe('slack-webhook check', () => {
  test('TC-1607 check fails when the default variable is empty and sends no message', async (t) => {
    const server = await startFakeHttp([], t);
    const ctx = await slackContext({ SLACK_DEFAULT: '', SLACK_PROJ: hookUrl(server) });
    const config = provider.configSchema.parse({ slackWebhook: { webhooks: { default: 'SLACK_DEFAULT', PROJ: 'SLACK_PROJ' } } });
    const result = await provider.check(await provider.create(config, ctx));
    assert.equal(result.ok, false);
    assert.match(result.message, /SLACK_DEFAULT/);
    assert.ok(!result.message.includes('SLACK_PROJ'));
    assert.equal(server.requests.length, 0);
  });

  test('TC-1607 check fails when a variable is not set at all', async () => {
    const ctx = await slackContext({});
    const config = provider.configSchema.parse({ slackWebhook: { webhooks: { default: 'SLACK_DEFAULT' } } });
    const result = await provider.check(await provider.create(config, ctx));
    assert.equal(result.ok, false);
  });

  test('FR-1603 check passes when all variables have a URL, and sends no message', async (t) => {
    const server = await startFakeHttp([], t);
    const ctx = await slackContext({ SLACK_DEFAULT: hookUrl(server) });
    const config = provider.configSchema.parse({ slackWebhook: { webhooks: { default: 'SLACK_DEFAULT', PROJ: 'SLACK_DEFAULT' } } });
    const result = await provider.check(await provider.create(config, ctx));
    assert.equal(result.ok, true);
    assert.equal(result.warnings, undefined);
    assert.equal(server.requests.length, 0);
  });

  test('TC-1607 FR-1603 check warns when there is no default entry', async (t) => {
    const server = await startFakeHttp([], t);
    const ctx = await slackContext({ SLACK_PROJ: hookUrl(server) });
    const config = provider.configSchema.parse({ slackWebhook: { webhooks: { PROJ: 'SLACK_PROJ' } } });
    const result = await provider.check(await provider.create(config, ctx));
    assert.equal(result.ok, true);
    assert.equal(result.warnings?.length, 1);
    assert.match(result.warnings.join(), /default.*breaker.*process-crash/);
    assert.equal(server.requests.length, 0);
  });

  test('FR-1603 check fails when a value is not a URL and does not show the value', async () => {
    const ctx = await slackContext({ SLACK_DEFAULT: 'SECRETPART not a url' });
    const config = provider.configSchema.parse({ slackWebhook: { webhooks: { default: 'SLACK_DEFAULT' } } });
    const result = await provider.check(await provider.create(config, ctx));
    assert.equal(result.ok, false);
    assert.match(result.message, /SLACK_DEFAULT/);
    assert.ok(!result.message.includes('SECRETPART'));
  });

  test('TC-1607 FR-1603 check passes with a warning when no webhook is configured', async () => {
    const ctx = await slackContext({});
    const result = await provider.check(await provider.create(provider.configSchema.parse({}), ctx));
    assert.equal(result.ok, true);
    assert.equal(result.warnings?.length, 1);
  });

  test('FR-1603 check fails for an instance that has no Slack notifier', async () => {
    const result = await provider.check({ adapters: [] });
    assert.equal(result.ok, false);
  });
});
