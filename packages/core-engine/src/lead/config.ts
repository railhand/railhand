import type { CoreConfig } from '../config/core-schema.ts';
import type { LeadConfig } from './types.ts';

/** What the Team Lead needs to know about the agent module that the config does not say. */
export interface LeadConfigInput {
  /** The `costReport` capability of the agent module (D-12). Default false. */
  costReport?: boolean;
  /** True while the config has `localModel`. The cost check then gives `ok` (AC-608.4). */
  localModel?: boolean;
  /** True when the role of `lead-triage` runs locally (AC-608.11). */
  advisorLocal?: boolean;
}

/** Makes the Team Lead settings from the core config (`teamLead`, `limits`, `agent`, `killSwitch`). */
export function leadConfig(core: CoreConfig, input: LeadConfigInput = {}): LeadConfig {
  const lead = core.teamLead;
  return {
    killSwitch: core.killSwitch,
    costReport: input.costReport ?? false,
    ...(input.localModel === true ? { localModel: true } : {}),
    ...(input.advisorLocal === true ? { advisorLocal: true } : {}),
    advisor: lead.advisor,
    maxTransientRetries: lead.maxTransientRetries,
    maxAdviceCalls: lead.maxAdviceCalls,
    maxLogLines: lead.maxLogLines,
    maxWaitMinutes: lead.maxWaitMinutes,
    maxReadyHours: lead.maxReadyHours,
    onError: lead.onError,
    breaker: lead.breaker,
    maxFixRounds: core.limits.maxFixRounds,
    maxParallelRuns: core.limits.maxParallelRuns,
    maxParallelParts: core.limits.maxParallelParts,
    maxRestarts: core.limits.maxRestarts,
    maxStoryCostUsd: core.limits.maxStoryCostUsd,
    agentMaxCostUsd: core.agent.maxCostUsd,
  };
}
