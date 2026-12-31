import { EXIT_SIGINT } from '../serve/loop.ts';
import type { SignalSource, StopSignal } from '../serve/loop.ts';

/**
 * Runs `work` with one handler for SIGINT and SIGTERM (AC-801.2). The first signal aborts the signal that `work` gets, so the
 * tools and units of the work stop and the `finally` blocks run. Then the exit code is 130 after SIGINT and 1 after SIGTERM,
 * also when `work` ended with another code or threw: a call that the signal stopped fails, and that is not a failure of the
 * command. The handlers are removed at the end.
 */
export async function withStopSignal(proc: SignalSource, work: (signal: AbortSignal) => Promise<number>): Promise<number> {
  const controller = new AbortController();
  let interrupted: StopSignal | undefined;
  const handlers = new Map<StopSignal, () => void>();
  for (const name of ['SIGINT', 'SIGTERM'] as const) {
    const handler = (): void => {
      interrupted ??= name;
      controller.abort();
    };
    handlers.set(name, handler);
    proc.on(name, handler);
  }
  try {
    const code = await work(controller.signal).catch((error: unknown) => {
      if (interrupted === undefined) throw error;
      return 1;
    });
    if (interrupted === undefined) return code;
    return interrupted === 'SIGINT' ? EXIT_SIGINT : 1;
  } finally {
    for (const [name, handler] of handlers) proc.off(name, handler);
  }
}
