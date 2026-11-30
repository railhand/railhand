import type { ToolProfile } from '@railhand/core-api';
import type { CoreConfig } from '../config/core-schema.ts';

/** The tool profile of each prompt of the core (agent-runs section 3.2). The role file never sets it (AC-604.3). */
const PROFILES: Readonly<Record<string, ToolProfile>> = {
  'analyze-repository': 'read-only',
  'refresh-knowledge': 'read-only',
  'fix-profile': 'read-only',
  'analyze-requirements': 'read-only',
  'write-spec': 'read-only',
  'review-spec': 'read-only',
  'fix-spec': 'read-only',
  'write-plan': 'read-only',
  'review-plan': 'read-only',
  'fix-plan': 'read-only',
  'review-code-spec': 'read-only',
  'review-code-standards': 'read-only',
  'write-pr-description': 'read-only',
  'lead-triage': 'read-only',
  'implement-part': 'edit-build',
  'fix-gate': 'edit-build',
  'fix-findings': 'edit-build',
  'resolve-conflicts': 'edit-build',
  'handle-pr-comment': 'edit-build',
  'update-best-practices': 'web-research',
};

/**
 * The tool profile of a prompt. A prompt that is not in the table of the core (for example the prompt of a plugin
 * review check) gets `read-only`, the safest profile.
 */
export function toolProfileOf(promptId: string): ToolProfile {
  return PROFILES[promptId] ?? 'read-only';
}

/** True when the profile has no right to change files, so the read-only guard runs after the run (D-31). */
export function isGuarded(profile: ToolProfile): boolean {
  return profile !== 'edit-build';
}

/**
 * True for a review run. It never continues a session (AC-602.3).
 * A prompt that the core does not know is treated as a review too, because it is read-only.
 */
export function isReviewPrompt(promptId: string): boolean {
  return promptId.startsWith('review-') || !Object.hasOwn(PROFILES, promptId);
}

/** The part of the config that sets the limits of a run. */
export type LimitsConfig = Pick<CoreConfig, 'agent'> & { teamLead: Pick<CoreConfig['teamLead'], 'maxTurns' | 'maxCostUsd'> };

/** The limits of one run (AC-602.1). */
export interface RunLimits {
  maxTurns: number;
  maxCostUsd: number;
  timeoutMs: number;
  stallMs: number;
}

/** A change of the limits of one unit. */
export interface LimitsOverride {
  maxTurns?: number;
  maxCostUsd?: number;
  timeoutMinutes?: number;
  stallMinutes?: number;
}

const MINUTE_MS = 60_000;

/**
 * The limits of a run from `agent.*`. The Team Lead advisor prompt `lead-triage` uses `teamLead.maxTurns`
 * and `teamLead.maxCostUsd` instead. A unit can lower or raise a value with `override`.
 */
export function limitsFor(promptId: string, config: LimitsConfig, override: LimitsOverride = {}): RunLimits {
  const lead = promptId === 'lead-triage';
  return {
    maxTurns: override.maxTurns ?? (lead ? config.teamLead.maxTurns : config.agent.maxTurns),
    maxCostUsd: override.maxCostUsd ?? (lead ? config.teamLead.maxCostUsd : config.agent.maxCostUsd),
    timeoutMs: (override.timeoutMinutes ?? config.agent.timeoutMinutes) * MINUTE_MS,
    stallMs: (override.stallMinutes ?? config.agent.stallMinutes) * MINUTE_MS,
  };
}
