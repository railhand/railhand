import type { CheckResult, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { z } from 'zod';
import { createDesktopNotifier, DesktopNotifier } from './notifier.ts';

export { notifyCommand, probeCommand, TOAST_SCRIPT } from './commands.ts';
export { createDesktopNotifier, desktopText, DesktopNotifier } from './notifier.ts';
export type { DesktopNotifierOptions, ProbeResult } from './notifier.ts';

/** The module has no config block. The schema is an empty strict object. */
const ConfigSchema = z.strictObject({});
type DesktopConfig = z.infer<typeof ConfigSchema>;

async function check(instance: ModuleInstance): Promise<CheckResult> {
  const adapter = instance.adapters.find((entry) => entry.adapter instanceof DesktopNotifier)?.adapter;
  if (!(adapter instanceof DesktopNotifier)) {
    return { ok: true, message: 'desktop: no notifier to check', warnings: ['The desktop notifier was not created, only console notifications work.'] };
  }
  const probe = await adapter.probe();
  if (probe.available) return { ok: true, message: `desktop: ${probe.command} works` };
  const warning = `${probe.command} is missing or does not work, so desktop notifications are off and only console notifications work.`;
  return { ok: true, message: `desktop: ${probe.command} not available`, warnings: [warning] };
}

const provider: ModuleProvider<DesktopConfig> = {
  id: 'desktop',
  configSchema: ConfigSchema,
  create(_config, ctx): Promise<ModuleInstance> {
    return Promise.resolve({
      adapters: [{ port: 'Notifier', id: 'desktop', adapter: createDesktopNotifier({ ctx }) }],
    });
  },
  check,
};

export default provider;
