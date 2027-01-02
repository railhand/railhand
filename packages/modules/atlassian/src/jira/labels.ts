import type { JiraSession } from './session.ts';
import { issuePath } from './types.ts';

/** Adds and removes labels in one edit of the issue, so Jira makes all changes or none. */
export async function changeLabels(session: JiraSession, key: string, add: string[], remove: string[]): Promise<void> {
  const update = [...add.map((label) => ({ add: label })), ...remove.map((label) => ({ remove: label }))];
  if (update.length > 0) await session.client.json('jira', 'PUT', issuePath(key), { body: { update: { labels: update } } });
}

/**
 * Replaces the label `jira.label` of a finished story by `<label>-done`, so the searches by the label do not find it any more (AC-1802.6).
 * A failed edit only writes a warning and never fails the caller: the record is already saved, and the poll tries again (AC-1802.7).
 */
export async function markFinished(session: JiraSession, key: string): Promise<void> {
  const { label } = session.jira;
  const done = `${label}-done`;
  try {
    // One edit with both changes, so a stop of the process never leaves the issue between them.
    await changeLabels(session, key, [done], [label]);
  } catch (error) {
    if (!session.ctx.isOrchError(error)) throw error;
    session.ctx.logger.warn('The label of a finished story cannot be changed. Check the right to edit the issue, or change the labels by hand', { key, add: done, remove: label, reason: error.message });
  }
}
