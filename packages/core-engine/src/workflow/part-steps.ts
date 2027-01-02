import type { PartRecord, PartState, StoryState } from '@railhand/core-api';
import type { Action } from './actions.ts';
import { decideCode, startCoding } from './code-steps.ts';
import { deriveStoryState } from './derive.ts';
import { marker, subTaskKeyOf } from './ids.ts';
import { firstPlanPassed, forPart, partContext, subTaskOf } from './part-helpers.ts';
import { effectiveState, isActivePart, RUNNING_PART_STATES } from './part-state.ts';
import type { PartContext } from './part-helpers.ts';
import { decidePlanning } from './plan-steps.ts';
import { decideHumanReview, decidePrReview } from './pr-steps.ts';
import { decideRebasing } from './rebase-steps.ts';
import { resumePart } from './resume.ts';
import { mayResume } from './status-sync.ts';
import { notify, setState } from './step-helpers.ts';
import type { StepContext } from './step-helpers.ts';

/**
 * True when the part holds a slot of `limits.maxParallelParts`. A `BLOCKED` part waits for a person and holds none (AC-310.4).
 * A `resume` of this tick puts it back to work, so it takes its slot before a new part can (AC-310.5).
 */
function holdsSlot(ctx: StepContext, part: PartRecord): boolean {
  if (part.state !== 'BLOCKED') return RUNNING_PART_STATES.includes(part.state);
  const signals = ctx.obs.parts?.[part.number]?.signals ?? [];
  return RUNNING_PART_STATES.includes(effectiveState(part)) && mayResume(ctx.record, subTaskKeyOf(ctx.record.key, part), signals);
}

/** The parts that may start coding now (AC-310.1): all first plans passed, blocking parts `DONE`, and a free slot. */
function startable(ctx: StepContext): Set<number> {
  const parts = ctx.record.parts.filter(isActivePart);
  const chosen = new Set<number>();
  if (!parts.every((part) => firstPlanPassed(ctx, part))) return chosen;
  let free = ctx.cfg.limits.maxParallelParts - parts.filter((part) => holdsSlot(ctx, part)).length;
  const done = new Set(parts.filter((part) => part.state === 'DONE').map((part) => part.number));
  for (const part of parts.filter((entry) => entry.state === 'PLANNED').sort((a, b) => a.number - b.number)) {
    if (free <= 0) break;
    if (!part.dependsOn.every((number) => done.has(number) || !parts.some((other) => other.number === number))) continue;
    chosen.add(part.number);
    free -= 1;
  }
  return chosen;
}

/** The rule of each part state (workflow section 2). A new state must get a rule here. `DONE` and `CANCELLED` give no action. */
const RULE_OF_STATE: Record<PartState, (pc: PartContext, mayStart: boolean) => Action[]> = {
  PLANNING: decidePlanning,
  PLAN_REVIEW: decidePlanning,
  PLANNED: (pc, mayStart) => (mayStart ? startCoding(pc) : []),
  CODING: decideCode,
  GATES: decideCode,
  AI_REVIEW: decideCode,
  FIXING: decideCode,
  REBASING: decideDelivery,
  PR_REVIEW: decideDelivery,
  HUMAN_REVIEW: decideDelivery,
  BLOCKED: (pc) => (mayResume(pc.record, subTaskOf(pc), pc.po.signals ?? []) ? resumePart(pc) : []),
  DONE: () => [],
  CANCELLED: () => [],
};

/** The rule of one part, by its state. */
function decidePart(pc: PartContext, mayStart: boolean): Action[] {
  return forPart(pc.part.number, RULE_OF_STATE[pc.part.state](pc, mayStart));
}

/** The states after the first delivery: the rebase, the pull request and the human review. */
function decideDelivery(pc: PartContext): Action[] {
  if (pc.part.state === 'REBASING') return decideRebasing(pc);
  return pc.part.state === 'PR_REVIEW' ? decidePrReview(pc) : decideHumanReview(pc);
}

/** The links of all pull requests of the story. */
function prLinks(parts: readonly PartRecord[]): string {
  const lines = parts.filter((part) => part.pr !== undefined).map((part) => `- ${part.title}: ${part.pr?.url ?? ''}`);
  return lines.join('\n');
}

/** The story follows its parts (FR-315). A change of the derived state is one `set-state`. */
function storyProgress(ctx: StepContext): Action[] {
  const { record } = ctx;
  const derived: StoryState = deriveStoryState(record.state, record.parts);
  if (derived === record.state) return [];
  if (derived === 'HUMAN_REVIEW') {
    const id = marker(record.key, 'story-review', record.history.length);
    const active = record.parts.filter(isActivePart);
    const links = prLinks(active);
    const body = `All parts have a pull request that waits for a review or is merged:\n${links}`;
    const urls = active.flatMap((part) => (part.pr === undefined ? [] : [part.pr.url]));
    const place = urls.length === 1 && urls[0] !== undefined ? { where: urls[0] } : { whereRef: 'story' as const };
    const text = { title: `${record.key} is ready for review`, action: 'Review the pull requests', report: links, ownerOnly: true, ...place };
    return [{ kind: 'post-message', storyKey: record.key, message: { marker: id, body }, idempotencyKey: id }, notify(ctx, 'story-ready', `${id}:notify`, text), setState(ctx, 'HUMAN_REVIEW', 'every part waits for a review or is done')];
  }
  return [setState(ctx, derived, derived === 'DONE' ? 'every part is done' : 'the parts changed')];
}

/** The rule for the story states `PLANNING`, `IMPLEMENTING` and `HUMAN_REVIEW`: each part, then the derived state of the story. */
export function decideParts(ctx: StepContext): Action[] {
  const mayStart = startable(ctx);
  const actions: Action[] = [];
  for (const part of ctx.record.parts.filter(isActivePart)) actions.push(...decidePart(partContext(ctx, part), mayStart.has(part.number)));
  return [...actions, ...storyProgress(ctx)];
}
