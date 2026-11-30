import type { StartRequest, TrackerUser } from '@railhand/core-api';
import type { Action } from './actions.ts';
import { marker } from './ids.ts';
import type { StartObservation, WorkflowConfig } from './types.ts';

function sameName(a: string | undefined, b: string | undefined): boolean {
  return a !== undefined && a.toLowerCase() === b?.toLowerCase();
}

/**
 * True when the story belongs to the user (AC-302.4). In local mode only the own stories are tracked: the owner is
 * `user.name`, or with the `atlassian` tracker the account of `user.email`. Other modes track every story (AC-302.5).
 */
export function isOwnStart(request: StartRequest, cfg: WorkflowConfig, trackerUser: TrackerUser | undefined): boolean {
  if (cfg.mode !== 'local') return true;
  if (sameName(request.owner, cfg.user.name)) return true;
  return trackerUser !== undefined && (sameName(request.owner, trackerUser.id) || sameName(request.owner, trackerUser.name));
}

/**
 * The rule for one start request (FR-302). It returns:
 * nothing for a story of another person in local mode,
 * a `duplicate-start` log event for a story that has a record (AC-302.2),
 * one message for an issue in a final status (AC-302.3),
 * else `accept-start` (AC-302.1). The owner is the person that the request names (AC-302.5).
 */
export function decideStart(start: StartObservation, cfg: WorkflowConfig): Action[] {
  const { request, existing, issue, trackerUser } = start;
  if (!isOwnStart(request, cfg, trackerUser)) return [];
  if (existing !== undefined) {
    return [{ kind: 'log', storyKey: existing.key, event: 'duplicate-start', details: { ref: request.ref, state: existing.state } }];
  }
  if (issue?.isFinal === true) {
    const key = request.key ?? issue.key;
    const body = `This issue is in the final status "${issue.status}", so the orchestrator does not start it. Open a new issue to start the work.`;
    const id = marker(key, 'start-rejected', 1);
    return [{ kind: 'post-message', storyKey: key, message: { marker: id, body }, idempotencyKey: id }];
  }
  return [{ kind: 'accept-start', request, owner: request.owner, idempotencyKey: marker(request.key ?? request.ref, 'start') }];
}
