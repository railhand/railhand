import type { CheckResult, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { SlackWebhookConfigSchema, type SlackWebhookConfig } from './config.ts';
import { createSlackNotifier, SlackWebhookNotifier } from './notifier.ts';

export { DEFAULT_WEBHOOK, SlackWebhookBlockSchema, SlackWebhookConfigSchema, type SlackWebhookBlock, type SlackWebhookConfig } from './config.ts';
export { messageKey, projectKeyOf, slackText } from './message.ts';
export { createSlackNotifier, SlackWebhookNotifier, type SlackNotifierOptions } from './notifier.ts';

async function check(instance: ModuleInstance): Promise<CheckResult> {
  const adapter = instance.adapters.find((entry) => entry.adapter instanceof SlackWebhookNotifier)?.adapter;
  if (!(adapter instanceof SlackWebhookNotifier)) return { ok: false, message: 'slack-webhook: this instance has no Slack notifier' };
  return adapter.checkWebhooks();
}

const provider: ModuleProvider<SlackWebhookConfig> = {
  id: 'slack-webhook',
  configSchema: SlackWebhookConfigSchema,
  create(config, ctx): Promise<ModuleInstance> {
    const notifier = createSlackNotifier({ ctx, webhooks: config.slackWebhook.webhooks });
    return Promise.resolve({ adapters: [{ port: 'Notifier', id: 'slack-webhook', adapter: notifier }] });
  },
  check,
};

export default provider;
