import { errorMessage } from '@railhand/core-api';
import { EXIT_SIGINT } from './loop.ts';
import type { SignalSource, StopSignal, WebHook } from './loop.ts';

/** The text that a person sees at the start of setup mode (AC-815.3). */
export const SETUP_START_LINE = 'Setup mode: only the web page runs. No story is handled.';

/** The text when the config cannot give a web page (AC-815.2). */
export const SETUP_NEEDS_WEB = 'serve --setup needs the web page. Add a web block and the web-ui module';

/** What `runSetup` needs. */
export interface SetupDeps {
  web: WebHook;
  signals: SignalSource;
  /** Prints a line of normal output. */
  out(text: string): void;
  /** Prints a line of error output. */
  err(text: string): void;
}

/**
 * Setup mode of `serve` (FR-815). It starts the web page and then waits for `SIGINT` or `SIGTERM`. It has no tick, no poll,
 * no request file, no retention and no unit, so the page "Settings" works while the config is wrong. It stops the page at the
 * end and returns the exit code of `serve`: 130 after `SIGINT`, 0 after `SIGTERM`, and 1 when the page does not start.
 */
export async function runSetup(deps: SetupDeps): Promise<number> {
  const stopped = new AbortController();
  let reason: StopSignal | undefined;
  const handlers = new Map<StopSignal, () => void>();
  for (const name of ['SIGINT', 'SIGTERM'] as const) {
    const handler = (): void => {
      reason ??= name;
      stopped.abort();
    };
    handlers.set(name, handler);
    deps.signals.on(name, handler);
  }
  try {
    try {
      await deps.web.start();
    } catch (error) {
      deps.err(`The web page did not start: ${errorMessage(error)}`);
      return 1;
    }
    deps.out(SETUP_START_LINE);
    if (!stopped.signal.aborted) await new Promise<void>((resolve) => { stopped.signal.addEventListener('abort', () => { resolve(); }, { once: true }); });
    await deps.web.stop().catch((error: unknown) => { deps.err(`The web page did not stop: ${errorMessage(error)}`); });
    return reason === 'SIGINT' ? EXIT_SIGINT : 0;
  } finally {
    for (const [name, handler] of handlers) deps.signals.off(name, handler);
  }
}
