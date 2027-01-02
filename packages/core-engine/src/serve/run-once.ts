import type { CommandIo } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import type { Logger } from '../log/logger.ts';
import { runListDue } from './list-due.ts';
import type { ListDueOrchestrator } from './list-due.ts';
import { EXIT_SIGINT } from './loop.ts';
import type { SignalSource, StopSignal } from './loop.ts';

/** The part of the orchestrator that `run-once` uses. */
export interface RunOnceOrchestrator extends ListDueOrchestrator {
  tick(options?: { poll?: boolean; only?: string }): Promise<{ stories: string[]; starts: number; failedStories: string[]; broken: string[]; pollError?: string }>;
  settled(): Promise<void>;
  /** `settled` and the follow-up ticks. The `Orchestrator` has it. */
  finish?(): Promise<void>;
  stop(): Promise<void>;
  limitTo(key: string | undefined): void;
  readonly tickCount: number;
}

/** Waits for the units and for the follow-up ticks. A test double without `finish` only waits for the units. */
function settle(orch: RunOnceOrchestrator): Promise<void> {
  return orch.finish === undefined ? orch.settled() : orch.finish();
}

/** What `runOnce` needs. */
export interface RunOnceDeps {
  orch: RunOnceOrchestrator;
  signals: SignalSource;
  io: CommandIo;
  logger: Pick<Logger, 'error'>;
  /** `--issue KEY`: only this story (AC-809.1). */
  issue?: string;
  /** Runs once, after the units ended (AC-810.1). Not in a dry run. */
  retention?: () => Promise<unknown>;
  /** Runs once, after the units ended: the cleanup of finished stories (AC-816.8). Not in a dry run. */
  cleanup?: () => Promise<unknown>;
  /** A dry run prints one JSON line for each action and writes nothing (AC-301.3). */
  dryRun?: boolean;
  /** `--list-due`: print the keys of new starts and of stories with a due unit, and write nothing (AC-809.4). */
  listDue?: boolean;
  /** `--json` with `--list-due`: print one JSON array. */
  json?: boolean;
  /** The command `run-once` ends with code 1 when the state of a story cannot be read (AC-809.1). Other commands do not. */
  failOnBroken?: boolean;
}

/** The retention and then the cleanup of finished stories, not in a dry run and not after a stop signal. */
async function afterUnits(deps: RunOnceDeps, stopped: () => boolean): Promise<void> {
  for (const step of [deps.retention, deps.cleanup]) {
    if (step !== undefined && deps.dryRun !== true && !stopped()) await step();
  }
}

/**
 * `railhand run-once [--issue KEY] [--dry-run]` (AC-809.1). With `listDue` it only lists the due stories (AC-809.4): one tick with a poll accepts the new starts and starts the
 * units that are due. Then it waits until no unit runs and no tick is queued. The tick after each unit runs the next due unit,
 * so all due units of all tracked stories (or of one story) are done in the order of the Team Lead. Exit code 0 when it ends
 * normally, 130 after SIGINT and 1 after SIGTERM (the work is not finished). A failed poll of the tracker, and with
 * `failOnBroken` a story whose state cannot be read, give 1 after the work of the other stories is done.
 */
export async function runOnce(deps: RunOnceDeps): Promise<number> {
  if (deps.listDue === true) {
    return runListDue({ orch: deps.orch, io: deps.io, logger: deps.logger, json: deps.json === true, ...(deps.issue === undefined ? {} : { issue: deps.issue }) });
  }
  let interrupted: StopSignal | undefined;
  const handlers = new Map<StopSignal, () => void>();
  for (const name of ['SIGINT', 'SIGTERM'] as const) {
    const handler = (): void => {
      interrupted ??= name;
      void deps.orch.stop().catch(() => undefined);
    };
    handlers.set(name, handler);
    deps.signals.on(name, handler);
  }
  let incomplete = false;
  try {
    deps.orch.limitTo(deps.issue);
    const report = await deps.orch.tick({ poll: true });
    await settle(deps.orch);
    await afterUnits(deps, () => interrupted !== undefined);
    const failed = report.failedStories.length === 0 ? '' : ` Stories with a failed action: ${report.failedStories.join(', ')}.`;
    deps.io.out(`run-once done after ${String(deps.orch.tickCount)} tick(s). Stories: ${report.stories.length === 0 ? 'none' : report.stories.join(', ')}. New starts: ${String(report.starts)}.${failed}`);
    if (report.pollError !== undefined) {
      incomplete = true;
      deps.io.err(`run-once: the poll of the tracker failed: ${report.pollError}`);
    }
    if (deps.failOnBroken === true && report.broken.length > 0) {
      incomplete = true;
      deps.io.err(`run-once: the state of these stories cannot be read: ${report.broken.join(', ')}. The log has the reason.`);
    }
  } catch (error) {
    deps.logger.error('run-once failed', { error: errorMessage(error) });
    deps.io.err(`run-once failed: ${errorMessage(error)}`);
    return 1;
  } finally {
    for (const [name, handler] of handlers) deps.signals.off(name, handler);
  }
  if (interrupted === undefined) return incomplete ? 1 : 0;
  return interrupted === 'SIGINT' ? EXIT_SIGINT : 1;
}
