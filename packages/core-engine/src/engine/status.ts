import type { FailureRecord } from '@railhand/core-api';
import type { BlockedEntry, LeadStatusData, StoryRuns, StoryTokens, WaitEntry } from '../commands/lead-status.ts';
import { readRunLog } from '../log/run-log.ts';
import type { RunLogEvent } from '../log/run-log.ts';
import { runStatsOfEvents } from '../log/run-stats.ts';
import { usageOfEvents } from '../log/usage.ts';
import { readFailureRecords } from '../lead/records.ts';
import type { Engine } from './build.ts';
import type { Prepared, TickRunner } from './tick-run.ts';

function textOf(event: RunLogEvent, key: string): string | undefined {
  const value = event[key];
  return typeof value === 'string' ? value : undefined;
}

/** The reason of the last block of a story (`part` undefined) or of a part, from the run log: a Team Lead block or a state change to `BLOCKED`. */
function lastBlockReason(events: readonly RunLogEvent[], part: number | undefined): string | undefined {
  let reason: string | undefined;
  for (const event of events) {
    if (event.kind === 'blocked' && (event.part ?? undefined) === part) reason = textOf(event, 'reason') ?? reason;
    else if (part !== undefined && event.kind === 'part-state' && event.part === part && event.to === 'BLOCKED') reason = textOf(event, 'reason') ?? reason;
  }
  return reason;
}

/** The blocked story and the blocked parts with their own reasons. A part does not get the reason of the story. */
function blockedOf(item: Prepared, events: readonly RunLogEvent[]): BlockedEntry[] {
  const last = item.record.history.at(-1);
  const storyReason = lastBlockReason(events, undefined) ?? (last?.to === 'BLOCKED' ? last.reason : undefined) ?? 'blocked';
  const story: BlockedEntry[] = item.record.state === 'BLOCKED' ? [{ storyKey: item.record.key, reason: storyReason.slice(0, 300) }] : [];
  const parts = item.record.parts
    .filter((part) => part.state === 'BLOCKED' && part.removed !== true)
    .map((part) => ({ storyKey: item.record.key, partNumber: part.number, reason: (lastBlockReason(events, part.number) ?? 'blocked').slice(0, 300) }));
  return [...story, ...parts];
}

/** The units that wait for a time that is still in the future, with the reason of the Team Lead decision. Reminders of question rounds are not units. */
function waitsOf(item: Prepared, now: Date): WaitEntry[] {
  return item.record.due
    .filter((entry) => Date.parse(entry.time) > now.getTime() && !entry.unit.includes(':reminder:'))
    .map((entry) => {
      const reason = item.record.decisions.find((decision) => decision.unit === entry.unit)?.reason;
      return { storyKey: item.record.key, unit: entry.unit, until: entry.time, ...(reason === undefined ? {} : { reason }) };
    });
}

/**
 * The data of `railhand lead status` (AC-707.3): the running units, the queue, the breakers, the blocked units, the waits, the failure records and the tokens of each story (AC-707.4).
 * It reads and decides like a tick, and it writes nothing and runs nothing. A new process knows the saved state only, so the running units
 * and the breakers are empty here. `mergeLiveStatus` adds the live data of a running `serve` process.
 */
export async function leadStatusData(engine: Engine, runner: TickRunner): Promise<LeadStatusData> {
  const items: Prepared[] = [];
  for (const key of (await engine.adapters.state.listActive()).sort()) {
    const item = await runner.prepare(key, true);
    if (item !== undefined) items.push(item);
  }
  const snapshot = await runner.snapshot(items, [], new Set(), true);
  const now = engine.options.clock.now();
  const failures: FailureRecord[] = [];
  const blocked: BlockedEntry[] = [];
  const tokens: StoryTokens[] = [];
  const runs: StoryRuns[] = [];
  failures.push(...readFailureRecords(await readRunLog(engine.paths.processLog).catch(() => [])));
  for (const item of items) {
    const events = await readRunLog(engine.paths.runLog(item.record.key)).catch(() => []);
    failures.push(...readFailureRecords(events));
    blocked.push(...blockedOf(item, events));
    const usage = usageOfEvents(events);
    if (usage !== undefined) tokens.push({ storyKey: item.record.key, usage });
    const stats = runStatsOfEvents(events);
    if (stats !== undefined) runs.push({ storyKey: item.record.key, stats });
  }
  return {
    running: snapshot.running,
    queue: snapshot.ready,
    breakers: snapshot.breakers,
    blocked,
    failures,
    waits: items.flatMap((item) => waitsOf(item, now)),
    ...(tokens.length === 0 ? {} : { tokens }),
    ...(runs.length === 0 ? {} : { runs }),
  };
}
