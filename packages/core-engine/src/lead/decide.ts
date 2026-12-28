import { closedBreaker, stepBreaker } from './breaker.ts';
import { blockKey, decideFailures } from './decide-failures.ts';
import type { FailurePhase } from './decide-failures.ts';
import { noProgressReason } from './health.ts';
import { startActions } from './start-units.ts';
import type { BreakerState, LeadAction, LeadConfig, LeadSnapshot, LeadStory } from './types.ts';

const INACTIVE = new Set(['BLOCKED', 'CANCELLED', 'DONE']);

function stopActions(snapshot: LeadSnapshot): LeadAction[] {
  return snapshot.running.map((unit) => ({ type: 'stop-run', storyKey: unit.storyKey, unit: unit.id, rule: 'LEAD-KILL-SWITCH' }));
}

/**
 * Closes the records whose unit family ended well after the record. An action without a unit (`lead`, `report-failure`,
 * `accept-start`) has the story key as family, so any unit of the story closes its record (AC-706.6).
 */
function closeRecords(stories: readonly LeadStory[]): LeadAction[] {
  const out: LeadAction[] = [];
  for (const story of stories) {
    for (const record of story.openRecords) {
      const anyUnit = record.family === story.key;
      const done = story.succeeded.some((unit) => (anyUnit || unit.family === record.family) && Date.parse(unit.time) >= Date.parse(record.time));
      if (done) out.push({ type: 'close-record', storyKey: story.key, recordId: record.id, family: record.family });
    }
  }
  return out;
}

function loopBlocks(stories: readonly LeadStory[], phase: FailurePhase): LeadAction[] {
  const out: LeadAction[] = [];
  for (const story of stories) {
    for (const loop of story.loops) {
      const reason = noProgressReason(loop);
      if (reason === undefined || phase.blocked.has(blockKey(story.key)) || phase.blocked.has(blockKey(story.key, loop.partNumber))) continue;
      // A part that is blocked, cancelled or removed is not blocked again. Its loop stays in the outcomes until a `resume`.
      if (loop.partNumber !== undefined && story.blockedParts.includes(loop.partNumber)) continue;
      const part = loop.partNumber === undefined ? {} : { partNumber: loop.partNumber };
      out.push({ type: 'block', storyKey: story.key, rule: 'LEAD-NO-PROGRESS', reason: `no-progress: ${reason}`, reportBy: 'advisor', inputs: { counts: loop.counts }, ...part });
      phase.blocked.add(blockKey(story.key, loop.partNumber));
    }
  }
  return out;
}

function breakerActions(snapshot: LeadSnapshot, phase: FailurePhase, cfg: LeadConfig, now: Date): { actions: LeadAction[]; states: Map<string, BreakerState> } {
  const states = new Map(snapshot.breakers.map((state) => [state.system, state]));
  const systems = new Set([...states.keys(), ...phase.failuresBySystem.keys(), ...snapshot.successes]);
  const actions: LeadAction[] = [];
  for (const system of [...systems].sort()) {
    const before = states.get(system) ?? closedBreaker(system);
    const successes = snapshot.successes.filter((name) => name === system).length;
    const step = stepBreaker(before, { newFailures: phase.failuresBySystem.get(system) ?? 0, successes }, cfg, now);
    states.set(system, step.state);
    if (step.event !== undefined || JSON.stringify(step.state) !== JSON.stringify(before)) {
      actions.push({ type: 'breaker', state: step.state, ...(step.event === undefined ? {} : { event: step.event }) });
    }
  }
  return { actions, states };
}

/**
 * One tick of the Team Lead (FR-701). It is a pure function: the same snapshot gives the same actions, so a lost wake-up,
 * a duplicate tick or a restart changes nothing. The order of the result is: failures, closed records, loops without progress,
 * breakers, then the units to start in the order of FR-707.
 * With `killSwitch` it only stops the running units (AC-703.7).
 */
export function decideLead(snapshot: LeadSnapshot, cfg: LeadConfig, now: Date): LeadAction[] {
  if (cfg.killSwitch) return stopActions(snapshot);
  const stories = snapshot.stories.filter((story) => !INACTIVE.has(story.state));
  const phase = decideFailures(stories, snapshot.ready, cfg, now);
  const actions: LeadAction[] = [...phase.actions, ...closeRecords(stories), ...loopBlocks(stories, phase)];
  const breakers = breakerActions(snapshot, phase, cfg, now);
  actions.push(...breakers.actions);
  const byKey = new Map(snapshot.stories.map((story) => [story.key, story]));
  actions.push(...startActions({ snapshot, cfg, now, stories: byKey, phase, breakers: breakers.states }));
  return actions;
}
