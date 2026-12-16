import type { Action, CommitPushAction } from './actions.ts';
import { partMarker } from './ids.ts';
import { deliveryOf, nextRound, partUnit, pendingPartIds, setPart } from './part-helpers.ts';
import type { PartContext } from './part-helpers.ts';

/** The files with conflicts of all rebase steps that the part has not used yet. */
function conflictedFiles(pc: PartContext): string[] {
  const files = pc.outcomes.flatMap((outcome) => (outcome.step === 'rebase' ? outcome.conflicts : []));
  return [...new Set(files)].sort();
}

/** The PR comment after a rebase (AC-316.3). */
export function rebaseComment(files: readonly string[], base: string): string {
  const list = files.length === 0 ? 'No file had a conflict.' : `Files with conflicts that were resolved:\n${files.map((file) => `- ${file}`).join('\n')}`;
  return `The branch was rebased onto \`${base}\`.\n\n${list}`;
}

/** The round of the newest rebase step that is pending. It does not change when the record is saved, so a repeat after a kill has the same key (W-M2). */
function rebaseRoundOf(pc: PartContext): number {
  return Math.max(0, ...pc.outcomes.filter((outcome) => outcome.step === 'rebase').map((outcome) => outcome.round));
}

/**
 * Gate 6 passed (AC-312.1 to AC-312.3). The branch is pushed. A part with a pull request updates it, a new part first asks for the
 * description. A rebase pushes with `--force-with-lease`, posts the list of conflicted files and returns to the state before (AC-316.3).
 */
export function deliver(pc: PartContext, push: CommitPushAction): Action[] {
  const { record, part } = pc;
  const handle = pendingPartIds(pc);
  if (part.state === 'REBASING') {
    const back = part.stateBefore ?? 'PR_REVIEW';
    const comment: Action = { kind: 'post-pr-comment', storyKey: record.key, part: part.number, body: rebaseComment(conflictedFiles(pc), pc.obs.parts?.[part.number]?.pr?.baseBranch ?? 'the default branch'), idempotencyKey: partMarker(record.key, 'rebase-comment', part.number, rebaseRoundOf(pc)) };
    const release: Action[] = back === 'HUMAN_REVIEW' ? [{ kind: 'remove-checkout', storyKey: record.key, part: part.number }] : [];
    return [push, comment, setPart(pc, back, 'rebased, gates passed', { handle, patch: { counters: { rebaseRounds: 0 } } }), ...release];
  }
  if (part.pr === undefined) return [push, partUnit(pc, 'write-pr-description')];
  const key = partMarker(record.key, 'pr', part.number, nextRound(pc, 'write-pr-description'));
  const update: Action = { kind: 'open-or-update-pr', storyKey: record.key, part: part.number, openComments: [], warnings: [], idempotencyKey: `${key}:update:${push.commit.unitId}` };
  const thread = deliveryOf(pc).pendingThread;
  const reply: Action[] = thread === undefined ? [] : [{ kind: 'reply-thread', storyKey: record.key, part: part.number, threadId: thread.id, reply: thread.reply, withCommitLink: true, resolve: true, idempotencyKey: `${partMarker(record.key, 'reply', part.number)}:${thread.id}` }];
  return [push, ...(pc.policy.ownsPullRequest ? [update] : []), ...reply, setPart(pc, 'PR_REVIEW', 'pushed after a fix', { handle })];
}
