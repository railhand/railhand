import type { DecisionRecord } from '@railhand/core-api';
import { classifyFailure, effectiveKind } from './failures.ts';
import type { Failure, LeadAction, LeadChoice, LeadConfig, LeadRule, LeadStory, ReadyUnit, WaitLeadAction } from './types.ts';

/** What the failure phase learned, for the later phases of the tick. */
export interface FailurePhase {
  actions: LeadAction[];
  /** New transient failures by system, for the breakers. */
  failuresBySystem: Map<string, number>;
  /** Stories and parts that the Team Lead blocks in this tick. The key is `<story>` or `<story>:<part>`. */
  blocked: Set<string>;
  /** Units that wait because their system answered 429, by unit ID. */
  waits: Map<string, string>;
}

/** The key of a blocked story or part in `FailurePhase.blocked`. */
export function blockKey(storyKey: string, partNumber?: number): string {
  return partNumber === undefined ? storyKey : `${storyKey}:${String(partNumber)}`;
}

function choiceOf(record: DecisionRecord): LeadChoice {
  return {
    rule: record.rule as LeadRule,
    action: record.action,
    reason: record.reason,
    ...(record.hint === undefined ? {} : { hint: record.hint }),
    ...(record.waitUntil === undefined ? {} : { waitUntil: record.waitUntil }),
  };
}

function savedDecision(story: LeadStory, failure: Failure, record: DecisionRecord, now: Date, phase: FailurePhase, ready: readonly ReadyUnit[]): void {
  // While the wait of a 429 is not over, a unit that became ready after the failure waits too (AC-702.7).
  if (record.action === 'wait' && record.waitUntil !== undefined && Date.parse(record.waitUntil) > now.getTime()) systemWaits(failure, record.waitUntil, ready, phase);
  const inputs = { unit: failure.unitId, saved: true };
  if (record.applied !== true) {
    if (record.action === 'block') {
      phase.actions.push({ type: 'block', storyKey: story.key, rule: record.rule as LeadRule, reason: record.reason, reportBy: 'template', failure, inputs, ...(failure.partNumber === undefined ? {} : { partNumber: failure.partNumber }) });
      phase.blocked.add(blockKey(story.key, failure.partNumber));
    } else {
      phase.actions.push({ type: 'resolve', storyKey: story.key, failure, choice: choiceOf(record), saved: true, inputs });
    }
    return;
  }
  if (record.action === 'wait' && record.waitUntil !== undefined && Date.parse(record.waitUntil) <= now.getTime()) {
    phase.actions.push({ type: 'release', storyKey: story.key, failure });
  }
}

function systemWaits(failure: Failure, until: string, ready: readonly ReadyUnit[], phase: FailurePhase): void {
  if (failure.httpStatus !== 429 || failure.system === undefined) return;
  const { system } = failure;
  for (const unit of ready) {
    if (!unit.needs.includes(system) || phase.waits.has(unit.id) || unit.id === failure.unitId) continue;
    const wait: WaitLeadAction = { type: 'wait', storyKey: unit.storyKey, ...(unit.partNumber === undefined ? {} : { partNumber: unit.partNumber }), unit: unit.id, until, rule: 'LEAD-TRANSIENT', reason: `${system} answered HTTP 429, all units of ${system} wait.` };
    phase.actions.push(wait);
    phase.waits.set(unit.id, until);
  }
}

function newFailure(story: LeadStory, failure: Failure, cfg: LeadConfig, now: Date, ready: readonly ReadyUnit[], phase: FailurePhase): void {
  const verdict = classifyFailure(story, failure, cfg, now);
  if (effectiveKind(failure) === 'transient' && failure.system !== undefined) {
    phase.failuresBySystem.set(failure.system, (phase.failuresBySystem.get(failure.system) ?? 0) + 1);
  }
  if (verdict.type === 'block') {
    const part = failure.partNumber === undefined ? {} : { partNumber: failure.partNumber };
    phase.actions.push({ type: 'block', storyKey: story.key, rule: verdict.rule, reason: verdict.reason, reportBy: verdict.reportBy, failure, inputs: verdict.inputs, ...part });
    phase.blocked.add(blockKey(story.key, failure.partNumber));
  } else if (verdict.type === 'ask') {
    phase.actions.push({ type: 'ask', storyKey: story.key, failure, rule: verdict.rule, counters: verdict.counters, inputs: verdict.inputs });
  } else {
    phase.actions.push({ type: 'resolve', storyKey: story.key, failure, choice: verdict.choice, saved: false, inputs: verdict.inputs });
    if (verdict.choice.waitUntil !== undefined) systemWaits(failure, verdict.choice.waitUntil, ready, phase);
  }
}

/**
 * Decides every open failure of the active stories (FR-702, FR-704). A failure that has a saved decision
 * is not decided again: an unapplied decision is applied (AC-704.7), a finished wait releases the unit.
 */
export function decideFailures(stories: readonly LeadStory[], ready: readonly ReadyUnit[], cfg: LeadConfig, now: Date): FailurePhase {
  const phase: FailurePhase = { actions: [], failuresBySystem: new Map(), blocked: new Set(), waits: new Map() };
  // A unit that has a saved wait keeps it, so it gets no second one in each tick.
  const held = new Set(stories.flatMap((story) => story.due.filter((entry) => Date.parse(entry.time) > now.getTime()).map((entry) => entry.unit)));
  const free = ready.filter((unit) => !held.has(unit.id));
  for (const story of stories) {
    for (const failure of story.failures) {
      const record = story.decisions.find((decision) => decision.unit === failure.unitId);
      if (record === undefined) newFailure(story, failure, cfg, now, ready, phase);
      else savedDecision(story, failure, record, now, phase, free);
    }
  }
  return phase;
}
