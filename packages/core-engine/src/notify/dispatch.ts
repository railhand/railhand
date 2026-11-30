import type { ModuleLogger, Notification, Notifier } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import type { Masker } from '../log/mask.ts';

/** Options of `createNotifyDispatcher`. */
export interface NotifyDispatcherOptions {
  /** The `console` notifier. It is always called first. */
  console: Notifier;
  /** The notifiers of `modules.notifiers`, in config order. */
  others: readonly Notifier[];
  logger: ModuleLogger;
  /** Hides secrets in the text of each notification before any notifier sees it (AC-804.3). */
  masker: Masker;
}

async function callNotifier(notifier: Notifier, n: Notification, logger: ModuleLogger): Promise<void> {
  try {
    await notifier.notify(n);
  } catch (error) {
    logger.warn('Notifier failed', { notifier: notifier.id, kind: n.kind, error: errorMessage(error) });
  }
}

/** The text fields pass the masker. The recipients stay as they are, because a notifier needs them to mention a person. */
function maskedCopy(n: Notification, masker: Masker): Notification {
  return {
    ...n,
    title: masker.mask(n.title),
    action: masker.mask(n.action),
    where: masker.mask(n.where),
    ...(n.report === undefined ? {} : { report: masker.mask(n.report) }),
  };
}

/**
 * Sends each masked notification to `console` and then to every other notifier (FR-1601).
 * A failing notifier, also one that throws at once, only gives a warning (AC-1601.4).
 * The step never fails because of a notification.
 */
export function createNotifyDispatcher(options: NotifyDispatcherOptions): Notifier {
  return {
    id: 'dispatch',
    async notify(n: Notification): Promise<void> {
      const safe = maskedCopy(n, options.masker);
      for (const notifier of [options.console, ...options.others]) {
        await callNotifier(notifier, safe, options.logger);
      }
    },
  };
}
