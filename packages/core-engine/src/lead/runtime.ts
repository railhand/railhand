import { OrchError } from '@railhand/core-api';
import type { Incident, LeadAdvisor, LeadDecision, RunMode, TrackerUser } from '@railhand/core-api';
import type { ExecContext } from '../actions/context.ts';
import type { BreakerBook } from './breaker.ts';
import type { RecordLog } from './records.ts';
import type { LeadConfig } from './types.ts';

/**
 * What the actions of the Team Lead need besides the executor context. T-11 builds it and gives it as `ExecutorOptions.lead`.
 */
export interface LeadRuntime {
  cfg: LeadConfig;
  advisor: LeadAdvisor;
  /** The log of events that belong to no story: `<workDir>/logs/process.jsonl`. */
  processLog: RecordLog;
  /** Hides secrets in every text that goes to a person, the tracker or the advisor (the shared `Masker`). */
  mask: (text: string) => string;
  /** Stops a running unit. The tick keeps an `AbortController` for each unit. */
  stopRun: (unitId: string) => void;
  /**
   * Registers an advisor run as a running unit of the story, so the kill switch, `cancel` and `stop()` can abort it.
   * `end` removes it again.
   */
  beginAdvice: (storyKey: string) => { signal: AbortSignal; end: () => void };
  breakers: BreakerBook;
  /** Saves the breaker states in the work folder, so a restart keeps them. Without it the breakers live in memory only. */
  saveBreakers?: () => Promise<void>;
  /** The people who get a notification that belongs to no story (breaker, process crash). */
  recipients: TrackerUser[];
  /** The mode and the tracker of the run. The options of a block report depend on them. */
  place: { mode: RunMode; tracker: string };
}

/** Runs one advisor call as a stoppable unit of the story. */
export async function adviseTracked(ctx: ExecContext, storyKey: string, incident: Incident): Promise<LeadDecision> {
  const lead = leadOf(ctx);
  const run = lead.beginAdvice(storyKey);
  try {
    return await lead.advisor.advise(incident, run.signal);
  } finally {
    run.end();
  }
}

/** The runtime of the Team Lead, or a `permanent` error when the composition root did not give one. */
export function leadOf(ctx: ExecContext): LeadRuntime {
  const lead = ctx.options.lead;
  if (lead === undefined) throw new OrchError('permanent', 'The Team Lead is not configured (ExecutorOptions.lead is missing)', { system: 'lead' });
  return lead;
}
