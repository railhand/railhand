import type { ProcessStatus } from '@railhand/core-api';
import { readFailureRecords } from '../lead/records.ts';
import { maskValue } from '../log/mask.ts';
import { readRunLog } from '../log/run-log.ts';
import type { Orchestrator } from './orchestrator.ts';

/** The result of `check()` of one module at the start. */
export interface ModuleCheckInfo {
  module: string;
  ok: boolean;
  message: string;
}

/** What `processStatus` needs besides the orchestrator. */
export interface StatusInput {
  startedAt: Date;
  checks: readonly ModuleCheckInfo[];
  /** Setup mode (FR-815). The status has `setupMode: true`. */
  setupMode?: boolean;
}

async function lastCrashOf(orch: Orchestrator): Promise<ProcessStatus['lastCrash']> {
  const events = await readRunLog(orch.engine.paths.processLog).catch(() => []);
  const crash = readFailureRecords(events).filter((record) => record.what === 'process crash').at(-1);
  if (crash === undefined) return undefined;
  const first = events.find((event) => event.kind === 'failure-record' && event.recordId === crash.id);
  const heartbeat = typeof first?.heartbeat === 'string' ? first.heartbeat : undefined;
  const units = Array.isArray(first?.units) ? first.units.filter((unit): unit is string => typeof unit === 'string') : [];
  return { time: crash.time, ...(heartbeat === undefined ? {} : { heartbeat }), units };
}

/** The state of the process for the page (core-api section 3.7). All text is masked. */
export async function processStatus(orch: Orchestrator, input: StatusInput): Promise<ProcessStatus> {
  const { engine } = orch;
  const now = engine.options.clock.now();
  const started = input.startedAt.toISOString();
  const poll = orch.lastPoll;
  const lastCrash = await lastCrashOf(orch);
  const status: ProcessStatus = {
    startedAt: started,
    uptimeSeconds: Math.max(0, Math.floor((now.getTime() - input.startedAt.getTime()) / 1000)),
    ...(lastCrash === undefined ? {} : { lastCrash }),
    killSwitch: orch.killSwitch,
    breakers: engine.breakers.states().map((state) => ({ system: state.system, open: state.status !== 'closed', ...(state.since === undefined ? {} : { since: state.since }), failures: state.failures })),
    moduleChecks: input.checks.map((check) => ({ ...check, checkedAt: started })),
    lastPolls: poll === undefined ? [] : [{ system: engine.core.modules.tracker, time: poll.time, ok: poll.ok }],
    ...(input.setupMode === true ? { setupMode: true } : {}),
  };
  return maskValue(status, engine.masker);
}
