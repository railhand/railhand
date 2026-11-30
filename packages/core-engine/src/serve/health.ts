import type { Clock, CommandIo } from '@railhand/core-api';
import type { Config } from '../config/types.ts';
import { readOptional } from '../platform/files.ts';
import { workPaths } from '../work/layout.ts';

/** The shortest time that a heartbeat may be old (AC-807.2). */
export const MIN_HEALTH_SECONDS = 300;

const DEFAULT_MARKDOWN_SECONDS = 60;
const DEFAULT_JIRA_MINUTES = 10;

function numberOf(block: unknown, key: string): number | undefined {
  if (typeof block !== 'object' || block === null) return undefined;
  const value = (block as Record<string, unknown>)[key];
  return typeof value === 'number' && value > 0 ? value : undefined;
}

/**
 * The poll interval of the tracker in seconds (AC-807.1): `markdown.pollSeconds` (default 60) or `jira.pollIntervalMinutes` (default 10).
 * Another tracker setup gives 60 seconds.
 */
export function pollSecondsOf(config: Config): number {
  if (config.modules.tracker === 'atlassian') return (numberOf(config.jira, 'pollIntervalMinutes') ?? DEFAULT_JIRA_MINUTES) * 60;
  return numberOf(config.markdown, 'pollSeconds') ?? DEFAULT_MARKDOWN_SECONDS;
}

/** The oldest healthy heartbeat: 3 poll intervals, but at least 5 minutes (AC-807.2). */
export function healthLimitSeconds(pollSeconds: number): number {
  return Math.max(MIN_HEALTH_SECONDS, 3 * pollSeconds);
}

/** What `health` needs. */
export interface HealthDeps {
  workDir: string;
  pollSeconds: number;
  clock: Clock;
}

/** The result of the health check. */
export interface HealthResult {
  ok: boolean;
  message: string;
}

/** Reads `<workDir>/heartbeat` and compares its age with the limit. It never takes the lock (AC-802.4). */
export async function checkHealth(deps: HealthDeps): Promise<HealthResult> {
  const file = workPaths(deps.workDir).heartbeatFile;
  const text = await readOptional(file);
  if (text === undefined) return { ok: false, message: `No heartbeat in ${file}. The serve command has not run in this work folder.` };
  const time = Date.parse(text.trim());
  if (Number.isNaN(time)) return { ok: false, message: `The heartbeat file ${file} does not hold a time (it is not a time: "${text.trim().slice(0, 40)}").` };
  const age = Math.max(0, Math.floor((deps.clock.now().getTime() - time) / 1000));
  const limit = healthLimitSeconds(deps.pollSeconds);
  if (age > limit) return { ok: false, message: `The last heartbeat is ${String(age)} seconds old, older than ${String(limit)} seconds. The serve process may be stuck or stopped.` };
  return { ok: true, message: `healthy: the last heartbeat is ${String(age)} seconds old (limit ${String(limit)} seconds)` };
}

/** `railhand health` (AC-807.2): exit code 0 when the heartbeat is young enough, else 1. */
export async function healthCommand(deps: HealthDeps, io: CommandIo): Promise<number> {
  const result = await checkHealth(deps);
  if (result.ok) io.out(result.message);
  else io.err(result.message);
  return result.ok ? 0 : 1;
}
