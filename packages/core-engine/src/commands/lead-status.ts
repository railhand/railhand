import type { AgentUsage, Clock, CommandIo, FailureRecord } from '@railhand/core-api';
import { formatRunStats } from '../log/run-stats.ts';
import type { StoryRunStats } from '../log/run-stats.ts';
import { formatUsage } from '../log/usage.ts';
import { orderReady, tierReason, isStarved } from '../lead/priority.ts';
import type { BreakerState, LeadConfig, ReadyUnit, RunningUnit } from '../lead/types.ts';

/** One blocked story or part with its reason. */
export interface BlockedEntry {
  storyKey: string;
  partNumber?: number;
  reason: string;
}

/** One unit that waits for a time that the Team Lead saved, for example after a transient failure or an HTTP 429. */
export interface WaitEntry {
  storyKey: string;
  unit: string;
  /** UTC time when the unit may run again. */
  until: string;
  reason?: string;
}

/** The tokens that the agent runs of one story used, from its run log (AC-707.4). */
export interface StoryTokens {
  storyKey: string;
  usage: AgentUsage;
}

/** The agent run counts of one story, from its run log (AC-707.5). */
export interface StoryRuns {
  storyKey: string;
  stats: StoryRunStats;
}

/** What `railhand lead status` shows. The tick makes it from the same data as `decideLead`. */
export interface LeadStatusData {
  running: readonly RunningUnit[];
  /** The ready units. The command puts them in the order of FR-707. */
  queue: readonly ReadyUnit[];
  breakers: readonly BreakerState[];
  blocked: readonly BlockedEntry[];
  failures: readonly FailureRecord[];
  /** Units that wait for a saved time. The data comes from the story records, so a new process knows it too. */
  waits?: readonly WaitEntry[];
  /** The tokens of each active story that has a number. Optional, so a snapshot or a test without it still fits. */
  tokens?: readonly StoryTokens[];
  /** The agent run counts of each active story that ran an agent. Optional, so a snapshot or a test without it still fits. */
  runs?: readonly StoryRuns[];
  /** Lines that say where the data comes from and what only a running `serve` process knows. */
  notes?: readonly string[];
}

/** What the command needs. */
export interface LeadStatusDeps {
  clock: Clock;
  cfg: Pick<LeadConfig, 'maxReadyHours'>;
  load(): Promise<LeadStatusData>;
}

const DAY_MS = 24 * 3_600_000;

function section(title: string, rows: readonly string[], empty: string | undefined): string[] {
  if (rows.length === 0 && empty === undefined) return [];
  return ['', title, ...(rows.length === 0 ? [`  ${empty ?? ''}`] : rows)];
}

function queueRows(data: LeadStatusData, now: Date, cfg: Pick<LeadConfig, 'maxReadyHours'>): string[] {
  return orderReady(data.queue, now, cfg).map((unit, index) => {
    const late = isStarved(unit, now, cfg) ? `waited more than ${String(cfg.maxReadyHours)} hours, runs first. ` : '';
    return `  ${String(index + 1)}. ${unit.id}  (${late}${tierReason(unit)}, story priority ${String(unit.storyPriority)})`;
  });
}

function failureRow(record: FailureRecord): string {
  return `  ${record.time}  ${record.storyKey ?? '-'}  ${record.step}  ${record.what}  ${record.kind}  ${record.status}${record.decision === undefined ? '' : `  (${record.decision})`}  ${record.message}`;
}

/** The text lines of the status (AC-707.3). */
export function formatLeadStatus(data: LeadStatusData, now: Date, cfg: Pick<LeadConfig, 'maxReadyHours'>): string[] {
  const notes = data.notes ?? [];
  const running = data.running.map((unit) => `  ${unit.id}${unit.startedAt === undefined ? '' : `  since ${unit.startedAt}`}`);
  const waits = (data.waits ?? []).map((wait) => `  ${wait.unit}  until ${wait.until}${wait.reason === undefined ? '' : `  ${wait.reason}`}`);
  const open = data.breakers.filter((state) => state.status !== 'closed').map((state) => `  ${state.system}  ${state.status}${state.since === undefined ? '' : `  since ${state.since}`}`);
  const blocked = data.blocked.map((entry) => `  ${entry.storyKey}${entry.partNumber === undefined ? '' : ` part ${String(entry.partNumber).padStart(2, '0')}`}  ${entry.reason}`);
  const tokens = (data.tokens ?? []).map((entry) => `  ${entry.storyKey}  ${formatUsage(entry.usage)}`);
  const runs = (data.runs ?? []).map((entry) => `  ${entry.storyKey}  ${formatRunStats(entry.stats)}`);
  const recent = data.failures.filter((record) => now.getTime() - Date.parse(record.time) <= DAY_MS).map(failureRow);
  const lines = [...notes, ...(notes.length > 0 ? [''] : []), 'Running units:', ...(running.length === 0 ? ['  none'] : running)];
  return [
    ...lines,
    ...section('Queue:', queueRows(data, now, cfg), 'empty'),
    ...section('Waiting:', waits, undefined),
    ...section('Open breakers:', open, 'none'),
    ...section('Blocked:', blocked, 'none'),
    ...section('Failures of the last 24 hours:', recent, 'none'),
    ...section('Agent tokens:', tokens, undefined),
    ...section('Agent runs:', runs, undefined),
  ];
}

/** `railhand lead status`: prints the running units, the queue with the reason of each position, the open breakers, the blocked units, the failures of the last 24 hours and the tokens of each story that has a number. */
export async function leadStatusCommand(args: readonly string[], deps: LeadStatusDeps, io: CommandIo): Promise<number> {
  if (args.length > 0 && args[0] !== 'status') {
    io.err(`Unknown lead command "${args[0] ?? ''}". Use: railhand lead status`);
    return 2;
  }
  for (const line of formatLeadStatus(await deps.load(), deps.clock.now(), deps.cfg)) io.out(line);
  return 0;
}
