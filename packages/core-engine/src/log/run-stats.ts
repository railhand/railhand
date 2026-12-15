import { REPAIR_PROMPT_ID } from '../prompts/checks.ts';
import type { RunLogEvent } from './run-log.ts';

/** Counts of agent runs of one story, computed from `agent-run-end` events in its run log (AC-608.10). */
export interface StoryRunStats {
  /** Total `agent-run-end` events. */
  total: number;
  /** `agent-run-end` events whose unit prompt ID is `repair-result`. */
  repairs: number;
  /** `agent-run-end` events whose `status` is not `completed` or whose `resultValid` is `false`. */
  failed: number;
}

function promptIdOf(event: RunLogEvent): string | undefined {
  const unit = typeof event.unit === 'string' ? event.unit : undefined;
  const parts = unit?.split(':');
  if (parts !== undefined && parts.length >= 2 && parts[1] !== '') return parts[1];
  return typeof event.promptId === 'string' && event.promptId !== '' ? event.promptId : undefined;
}

/**
 * Counts the total, `repair-result` and failed agent runs from `agent-run-end` events (AC-608.10).
 * Returns `undefined` when there is no `agent-run-end` event in the list.
 */
export function runStatsOfEvents(events: readonly RunLogEvent[]): StoryRunStats | undefined {
  let total = 0;
  let repairs = 0;
  let failed = 0;
  for (const event of events) {
    if (event.kind !== 'agent-run-end') continue;
    total += 1;
    if (promptIdOf(event) === REPAIR_PROMPT_ID) repairs += 1;
    if (event.status !== 'completed' || event.resultValid === false) failed += 1;
  }
  return total === 0 ? undefined : { total, repairs, failed };
}

function grouped(value: number): string {
  return value.toLocaleString('en-US');
}

/** Plain text for run counts, for example `12 runs, 2 repairs, 3 failed`. Zero repair or failed counts are left out (AC-608.10). */
export function formatRunStats(stats: StoryRunStats): string {
  const parts = [`${grouped(stats.total)} ${stats.total === 1 ? 'run' : 'runs'}`];
  if (stats.repairs > 0) parts.push(`${grouped(stats.repairs)} ${stats.repairs === 1 ? 'repair' : 'repairs'}`);
  if (stats.failed > 0) parts.push(`${grouped(stats.failed)} failed`);
  return parts.join(', ');
}
