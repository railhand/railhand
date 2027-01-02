import type { Question } from '@railhand/core-api';
import type { Action } from './actions.ts';
import { partMarker, subTaskKeyOf } from './ids.ts';
import { forPart, partContext, pendingPartIds, setPart } from './part-helpers.ts';
import { resumePart } from './resume.ts';
import { mayResume } from './status-sync.ts';
import { askRound, pendingIds, setState } from './step-helpers.ts';
import type { StepContext } from './step-helpers.ts';

/** States where a signal of a person has no effect: the work is over. */
const FINAL = ['DONE', 'CANCELLED'];

const REFINE_QUESTION: Question = {
  id: 'Q-REFINE',
  title: 'What must be clarified or changed?',
  context: 'A person asked for more refinement of the requirements. Write what is missing or wrong.',
  options: [],
  recommended: '',
};

function has(ctx: StepContext, kind: string): boolean {
  return ctx.obs.signals.some((signal) => signal.kind === kind);
}

/**
 * `cancel` (AC-318.1): stop the runs of the parts, then the story. Open pull requests get one comment and stay open. The comment is
 * best effort, so a locked conversation or a code host that is down does not stop the cancel.
 * The remote branches stay. Local checkouts are removed only when their work is safe on the remote (AC-803.3). Then `CANCELLED`.
 */
function cancel(ctx: StepContext): Action[] {
  const { record } = ctx;
  const parts = record.parts.filter((part) => part.removed !== true && part.state !== 'DONE' && part.state !== 'CANCELLED');
  const actions: Action[] = [{ kind: 'stop-runs', storyKey: record.key, parts: parts.map((part) => part.number) }];
  for (const part of parts) {
    const pr = ctx.obs.parts?.[part.number]?.pr;
    if (part.pr !== undefined && pr?.state !== 'closed') {
      const comment: Action = { kind: 'post-pr-comment', storyKey: record.key, part: part.number, body: 'Stopped by cancel.', bestEffort: true, idempotencyKey: partMarker(record.key, 'cancel-comment', part.number) };
      actions.push(...forPart(part.number, [comment]));
    }
  }
  for (const part of parts) actions.push(...forPart(part.number, [{ kind: 'remove-checkout', storyKey: record.key, part: part.number }]));
  for (const part of parts) {
    const pc = partContext(ctx, part);
    actions.push(...forPart(part.number, [setPart(pc, 'CANCELLED', 'cancel', { handle: pendingPartIds(pc) })]));
  }
  // A cancelled story is not read again, so it waits until each part is cancelled.
  actions.push({ ...setState(ctx, 'CANCELLED', 'cancel', { handle: pendingIds(ctx.obs) }), afterParts: true });
  return actions;
}

/**
 * `resume` of a blocked story and of its blocked parts (AC-318.2). The counter of the loop that blocked is set to 0. The Team Lead
 * can block the spec loop before its limit, when it makes no progress, so that loop starts again from 0 too.
 */
function resume(ctx: StepContext): Action[] {
  const { record, cfg } = ctx;
  const allowed = (issueKey: string): boolean => mayResume(record, issueKey, ctx.obs.signals);
  // A part with a broken `delivery.json` stays blocked, because its `update-delivery` would fail. A resume after the repair takes it.
  const blocked = record.parts.filter((part) => part.state === 'BLOCKED' && ctx.obs.parts?.[part.number]?.brokenDelivery !== true && allowed(subTaskKeyOf(record.key, part)));
  const actions: Action[] = blocked.flatMap((part) => forPart(part.number, resumePart(partContext(ctx, part))));
  if (record.state === 'BLOCKED' && allowed(record.key)) {
    const counters = {
      ...(record.counters.refinementRounds >= cfg.limits.maxRefinementRounds ? { refinementRounds: 0 } : {}),
      ...(record.counters.specFixRounds > 0 ? { specFixRounds: 0 } : {}),
    };
    actions.push(setState(ctx, record.stateBefore ?? 'ANALYZING', 'resume', { patch: { counters } }));
  }
  return actions;
}

/** `needs-refinement` in any state (AC-317.1): one question round, then the story returns to `ANALYZING` after the answers. */
function needsRefinement(ctx: StepContext): Action[] {
  return askRound(ctx, { kind: 'questions', questions: [REFINE_QUESTION], handle: [], returnTo: 'ANALYZING' });
}

const NOT_REFINABLE = ['ANALYZING', 'NEEDS_REFINEMENT', 'BLOCKED', 'REVIEWING', 'REVIEWED', ...FINAL];

/**
 * The signals that count in every state, checked before the rule of the state: `cancel`, `resume` and `needs-refinement`.
 * Returns `undefined` when no such signal needs an action.
 */
export function decideControl(ctx: StepContext): Action[] | undefined {
  const { state } = ctx.record;
  if (FINAL.includes(state)) return undefined;
  if (has(ctx, 'cancel')) return cancel(ctx);
  if (has(ctx, 'resume')) {
    const actions = resume(ctx);
    if (actions.length > 0) return actions;
  }
  if (has(ctx, 'needs-refinement') && !NOT_REFINABLE.includes(state)) return needsRefinement(ctx);
  return undefined;
}

