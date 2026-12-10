import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModuleContext, ModuleProvider, Notification, Notifier } from '@railhand/core-api';
import { z } from 'zod';

/** The block `customNotifier` of the config file. The file name has no folder, so the notifier stays in its data folder. */
const ConfigSchema = z.strictObject({
  customNotifier: z
    .strictObject({
      fileName: z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Must be a file name without a folder')
        .default('notifications.jsonl'),
    })
    .default({ fileName: 'notifications.jsonl' }),
});
type Config = z.infer<typeof ConfigSchema>;

/** Writes one JSON line per notification to a file in the data folder of the module. */
class JsonLinesNotifier implements Notifier {
  readonly id = 'custom-notifier';

  private readonly ctx: ModuleContext;
  private readonly file: string;

  constructor(ctx: ModuleContext, file: string) {
    this.ctx = ctx;
    this.file = file;
  }

  async notify(notification: Notification): Promise<void> {
    const line = JSON.stringify({ at: this.ctx.clock.now().toISOString(), ...notification });
    try {
      await appendFile(this.file, `${line}\n`, 'utf8');
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw this.ctx.error('permanent', `Cannot write the notification to ${this.file}: ${reason}`);
    }
  }
}

const provider: ModuleProvider<Config> = {
  id: 'custom-notifier',
  configSchema: ConfigSchema,
  create(config, ctx) {
    const notifier = new JsonLinesNotifier(ctx, join(ctx.dataDir, config.customNotifier.fileName));
    return Promise.resolve({ adapters: [{ port: 'Notifier', id: 'custom-notifier', adapter: notifier }] });
  },
  check() {
    return Promise.resolve({ ok: true, message: 'custom-notifier: ready, the check writes nothing' });
  },
};

export default provider;
