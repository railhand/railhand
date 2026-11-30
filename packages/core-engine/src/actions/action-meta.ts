import type { ActionKind } from '../workflow/actions.ts';

/** The system of a write, by the names that `ReadyUnit.needs` and the breakers use. */
export type ActionSystem = 'code-host' | 'tracker' | 'docs';

/** What the executor knows about an action kind besides its handler. */
export interface ActionMeta {
  /** The system that the action writes to. A local action has none. */
  system?: ActionSystem;
  /**
   * Long git or scan work inside the tick: the clone and fetch of a review request, the diff checks, the rebase and the commit with its push.
   * It is not a unit, so it stays instant (workflow section 4), but the kill switch holds it (AC-703.7) and it takes one slot of
   * `limits.maxParallelRuns` while it runs (FR-707). The breaker and the wait after a failure are checked by `checkHold` (AC-702.1, AC-703.6).
   */
  heavy?: true;
}

const CODE_HOST: ActionMeta = { system: 'code-host' };
const HEAVY: ActionMeta = { system: 'code-host', heavy: true };
const TRACKER: ActionMeta = { system: 'tracker' };
const LOCAL: ActionMeta = {};

/** One entry for each action kind. A kind that is missing here is a type error. */
export const META: Record<ActionKind, ActionMeta> = {
  'accept-start': LOCAL, 'adopt-pr': CODE_HOST, 'update-record': LOCAL, schedule: LOCAL, log: LOCAL, 'record-decisions': LOCAL, 'report-failure': LOCAL, notify: LOCAL, lead: LOCAL,
  'run-unit': LOCAL, 'prepare-knowledge': LOCAL, 'run-gates': LOCAL, 'write-spec-files': LOCAL, 'write-requirements': LOCAL, 'run-code-gates': LOCAL, 'review-gates': { heavy: true },
  'write-plan-files': LOCAL, 'remove-checkout': LOCAL, 'update-delivery': LOCAL, 'stop-runs': LOCAL, 'publish-spec': { system: 'docs' },
  'set-state': TRACKER, 'set-part-state': TRACKER, 'close-subtask': TRACKER, 'attach-plan': TRACKER, 'set-dependencies': TRACKER,
  'post-questions': TRACKER, 'post-message': TRACKER, 'start-new-review': TRACKER, 'upsert-subtasks': TRACKER,
  'create-checkout': CODE_HOST, 'open-or-update-pr': CODE_HOST, 'mark-ready': CODE_HOST, 'request-reviewers': CODE_HOST, 'request-bot-review': CODE_HOST, 'reply-thread': CODE_HOST, 'post-pr-comment': CODE_HOST, 'create-review': CODE_HOST,
  'review-read': HEAVY, rebase: HEAVY, 'commit-push': HEAVY,
};
