import { z } from 'zod';

/** The key of the entry that is used when a project has no entry of its own. */
export const DEFAULT_WEBHOOK = 'default';

/** The `slackWebhook` config block. It names variables, never a URL (FR-203). */
export const SlackWebhookBlockSchema = z.strictObject({
  /**
   * The map of project key to the NAME of the environment variable that holds the webhook URL.
   * The key `default` is used for a project without an entry.
   */
  webhooks: z
    .record(
      z.string().min(1),
      z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'Must be an environment variable name such as SLACK_WEBHOOK_URL, not the URL itself'),
    )
    .default({}),
});
export type SlackWebhookBlock = z.infer<typeof SlackWebhookBlockSchema>;

/** The schema of the module: the blocks of `configKeys`, strict. */
export const SlackWebhookConfigSchema = z.strictObject({
  slackWebhook: SlackWebhookBlockSchema.default({ webhooks: {} }),
});
export type SlackWebhookConfig = z.infer<typeof SlackWebhookConfigSchema>;
