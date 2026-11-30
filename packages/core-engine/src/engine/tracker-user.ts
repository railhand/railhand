import type { IssueTracker, TrackerUser } from '@railhand/core-api';

/**
 * The tracker account of the configured person (AC-213.2). The tracker gives it with `currentUser`.
 * A tracker without the method, or a call that fails, gives `undefined`. The e-mail of the git author is never asked for.
 */
export async function configuredTrackerUser(tracker: IssueTracker): Promise<TrackerUser | undefined> {
  if (tracker.currentUser === undefined) return undefined;
  return tracker.currentUser().catch(() => undefined);
}
