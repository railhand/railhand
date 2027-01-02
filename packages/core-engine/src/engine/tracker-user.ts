import { isOrchError } from '@railhand/core-api';
import type { IssueTracker, RunMode, TrackerUser } from '@railhand/core-api';

/**
 * The tracker account of the configured person (AC-213.2). The tracker gives it with `currentUser`.
 * A tracker without the method, or a call that fails, gives `undefined`. The e-mail of the git author is never asked for.
 */
export async function configuredTrackerUser(tracker: IssueTracker): Promise<TrackerUser | undefined> {
  if (tracker.currentUser === undefined) return undefined;
  return tracker.currentUser().catch(() => undefined);
}

/**
 * The owner of a story that the command line adds in local mode (AC-302.5): the tracker account of the configured person,
 * else `user.name`. A tracker that refuses the lookup for good counts as no account. Another failure is thrown, else a short
 * tracker problem would save a wrong owner for ever. Other modes give `undefined`, so the reporter of the issue is the owner.
 */
export async function localStartOwner(tracker: IssueTracker, mode: RunMode, userName: string | undefined): Promise<string | undefined> {
  if (mode !== 'local') return undefined;
  try {
    return (await tracker.currentUser?.())?.id ?? userName;
  } catch (error) {
    if (isOrchError(error) && error.kind === 'permanent') return userName;
    throw error;
  }
}
