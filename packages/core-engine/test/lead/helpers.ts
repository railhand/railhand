import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { leadConfig } from '../../src/lead/config.ts';
import type { LeadConfigInput } from '../../src/lead/config.ts';
import type { Failure, LeadAction, LeadConfig, LeadSnapshot, LeadStory, ReadyUnit } from '../../src/lead/types.ts';

/** The time of the decisions in the tests. */
export const NOW = new Date('2026-10-28T10:00:00.000Z');

/** The Team Lead settings with the defaults of the core config. `patch` changes core config keys. */
export function cfgOf(patch: Record<string, unknown> = {}, input: LeadConfigInput = { costReport: true }): LeadConfig {
  return leadConfig(CoreConfigSchema.parse(patch), input);
}

/** A story view with no failure. */
export function storyOf(patch: Partial<LeadStory> = {}): LeadStory {
  return {
    key: 'TASK-0001',
    state: 'IMPLEMENTING',
    priority: 3,
    costUsd: 0,
    counters: { refinementRounds: 0, specFixRounds: 0, adviceCalls: 0, restarts: {}, transientRetries: {} },
    due: [],
    decisions: [],
    markers: [],
    blockedParts: [],
    fixRounds: {},
    replans: {},
    failures: [],
    loops: [],
    openRecords: [],
    succeeded: [],
    ...patch,
  };
}

/** A failed unit. The kind is `agent` unless the patch says another. */
export function failureOf(patch: Partial<Failure> = {}): Failure {
  return { storyKey: 'TASK-0001', unitId: 'TASK-0001:fix-spec:1', step: 'fix-spec', state: 'SPEC_DRAFTING', kind: 'agent', message: 'The agent stalled', time: NOW.toISOString(), ...patch };
}

/** A ready unit of tier 3. */
export function unitOf(patch: Partial<ReadyUnit> = {}): ReadyUnit {
  const id = patch.id ?? 'TASK-0001:analyze-requirements:1';
  return {
    id,
    storyKey: 'TASK-0001',
    step: 'analyze-requirements',
    tier: 3,
    storyPriority: 3,
    readySince: NOW.toISOString(),
    agent: true,
    needs: [],
    actions: [{ kind: 'log', storyKey: patch.storyKey ?? 'TASK-0001', event: 'unit-start', details: { id } }],
    ...patch,
  };
}

/** A snapshot with one story and no unit. */
export function snapOf(patch: Partial<LeadSnapshot> = {}): LeadSnapshot {
  return { stories: [storyOf()], ready: [], running: [], breakers: [], successes: [], ...patch };
}

/** All actions of a type. */
export function ofType<T extends LeadAction['type']>(actions: readonly LeadAction[], type: T): Extract<LeadAction, { type: T }>[] {
  return actions.filter((action): action is Extract<LeadAction, { type: T }> => action.type === type);
}

/** The IDs of the units that start. */
export function started(actions: readonly LeadAction[]): string[] {
  return ofType(actions, 'start').map((action) => action.unit.id);
}

/** A time that is `ms` after `NOW`. */
export function after(ms: number): Date {
  return new Date(NOW.getTime() + ms);
}
