import type { Action } from './actions.ts';
import { marker } from './ids.ts';
import type { StartObservation } from './types.ts';

/**
 * The rule for one start request (FR-302). It returns:
 * a `duplicate-start` log event for a story that has a record (AC-302.2),
 * `accept-start` with `takeBack` for an explicit start of a story that the tracker left out (AC-302.8),
 * one message for an issue in a final status (AC-302.3),
 * else `accept-start` (AC-302.1). The owner is the person that the request names (AC-302.5).
 * It does not look at the owner to filter: in local mode the tracker gives only the stories of the person (AC-302.4).
 */
export function decideStart(start: StartObservation): Action[] {
  const { request, existing, issue } = start;
  const accept: Action = { kind: 'accept-start', request, owner: request.owner, idempotencyKey: marker(request.key ?? request.ref, 'start') };
  if (existing !== undefined) {
    if (start.leftOut === true) return [{ ...accept, takeBack: true }];
    return [{ kind: 'log', storyKey: existing.key, event: 'duplicate-start', details: { ref: request.ref, state: existing.state } }];
  }
  if (issue?.isFinal === true) {
    const key = request.key ?? issue.key;
    const body = `This issue is in the final status "${issue.status}", so the orchestrator does not start it. Open a new issue to start the work.`;
    const id = marker(key, 'start-rejected', 1);
    return [{ kind: 'post-message', storyKey: key, message: { marker: id, body }, idempotencyKey: id }];
  }
  return [accept];
}
