import type { CommandIo } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import type { Engine } from '../engine/build.ts';
import type { Prepared, TickRunner } from '../engine/tick-run.ts';
import { decideLead } from '../lead/decide.ts';
import type { Logger } from '../log/logger.ts';

/** The part of the orchestrator that `--list-due` uses. */
export interface ListDueOrchestrator {
  /** The keys of the new starts and of the stories with a due unit, in Team Lead order. It makes no write. */
  listDue(options?: { only?: string }): Promise<string[]>;
}

/** What `runListDue` needs. */
export interface ListDueDeps {
  orch: ListDueOrchestrator;
  io: CommandIo;
  logger: Pick<Logger, 'error'>;
  /** `--issue KEY`: only this story. */
  issue?: string;
  /** `--json`: print one JSON array. Else one key on each line. */
  json?: boolean;
}

function unique(keys: readonly string[]): string[] {
  return [...new Set(keys)];
}

/**
 * The keys of the stories with a due unit (AC-809.4). It reads and decides like a tick and it writes nothing: the stories are
 * prepared in dry mode, the failures of the sink stay in place and no action runs. The Team Lead decides with a free queue,
 * so every unit that could start now is counted, not only the ones that fit into `maxParallelRuns`. The result is in the
 * order of FR-707 (tier, story priority, part number, ready time). Signals of requests are in memory, so a new process has none.
 */
export async function dueStoryKeys(engine: Engine, runner: TickRunner, only?: string): Promise<string[]> {
  const items: Prepared[] = [];
  for (const key of (await engine.adapters.state.listActive()).sort()) {
    if (only !== undefined && key !== only) continue;
    const item = await runner.prepare(key, true);
    if (item !== undefined) items.push(item);
  }
  const snapshot = { ...(await runner.snapshot(items, [], new Set(), true)), running: [] };
  const free = { ...engine.leadCfg, maxParallelRuns: Number.MAX_SAFE_INTEGER };
  const actions = decideLead(snapshot, free, engine.options.clock.now());
  return unique(actions.flatMap((action) => (action.type === 'start' ? [action.unit.storyKey] : [])));
}

/** The keys of the new starts from the read-only `findStarts` (a start without a key waits for the tracker to give one). */
export async function newStartKeys(engine: Engine, only?: string): Promise<string[]> {
  const starts = await engine.adapters.tracker.findStarts();
  return starts.flatMap((start) => (start.key === undefined || (only !== undefined && start.key !== only) ? [] : [start.key]));
}

/** The text of the answer: a JSON array, or one key on each line (a sentence when none is due). */
export function formatDue(keys: readonly string[], json: boolean): string[] {
  if (json) return [JSON.stringify(keys)];
  return keys.length === 0 ? ['No story is due.'] : [...keys];
}

/** `railhand run-once --list-due [--json] [--issue KEY]` (AC-809.4). Exit code 0, or 1 when the tracker or the state cannot be read. */
export async function runListDue(deps: ListDueDeps): Promise<number> {
  try {
    const keys = await deps.orch.listDue(deps.issue === undefined ? {} : { only: deps.issue });
    for (const line of formatDue(keys, deps.json === true)) deps.io.out(line);
    return 0;
  } catch (error) {
    const message = errorMessage(error);
    deps.logger.error('run-once --list-due failed', { error: message });
    deps.io.err(`run-once --list-due failed: ${message}`);
    return 1;
  }
}
