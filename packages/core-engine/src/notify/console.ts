import type { ModuleLogger, Notification, Notifier, RunMode } from '@railhand/core-api';
import { formatBlock, formatNotice, terminalSignals } from './format.ts';

/** The part of a stream that the console notifier needs. `process.stdout` fits. */
export interface OutputStream {
  write(text: string): unknown;
  readonly isTTY?: boolean;
}

/** Options of `createConsoleNotifier`. */
export interface ConsoleNotifierOptions {
  mode: RunMode;
  /** The JSON logger of the core. It masks and writes the log line (FR-804). */
  logger: ModuleLogger;
  /** Default `process.stdout`. */
  stdout?: OutputStream;
  /** Default `process.env`. Only `TERM_PROGRAM` is read. */
  env?: Readonly<Record<string, string | undefined>>;
  /** `notify.console.terminalSignals`. Default `true`. */
  terminalSignals?: boolean;
  /** The masking helper of the core (FR-804). Default: no change. */
  mask?: (text: string) => string;
}

function logFields(n: Notification): Record<string, unknown> {
  return {
    kind: n.kind,
    ...(n.storyKey === undefined ? {} : { storyKey: n.storyKey }),
    ...(n.projectKey === undefined ? {} : { projectKey: n.projectKey }),
    title: n.title,
    action: n.action,
    where: n.where,
    ...(n.report === undefined ? {} : { report: n.report }),
  };
}

/**
 * The `console` notifier (FR-1601). It is always on.
 * - `local`: the three-line block on stdout, and on a TTY the signals BEL and OSC 9 (D-15).
 * - `github-actions`: one `::notice` line.
 * - `service`: only the JSON log line, no stdout text and no terminal signals.
 * In every mode the facts also go to the log.
 */
export function createConsoleNotifier(options: ConsoleNotifierOptions): Notifier {
  const stdout = options.stdout ?? process.stdout;
  const env = options.env ?? process.env;
  const mask = options.mask ?? ((text: string): string => text);
  const signals = options.terminalSignals ?? true;
  return {
    id: 'console',
    notify(n: Notification): Promise<void> {
      options.logger.info('ACTION NEEDED', logFields(n));
      if (options.mode === 'github-actions') {
        stdout.write(mask(formatNotice(n)));
      } else if (options.mode === 'local') {
        stdout.write(mask(formatBlock(n)));
        if (signals && stdout.isTTY === true) stdout.write(mask(terminalSignals(n.title, env.TERM_PROGRAM)));
      }
      return Promise.resolve();
    },
  };
}
