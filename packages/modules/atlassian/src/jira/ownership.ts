import type { Tracked } from './session.ts';

/**
 * The rule of local mode (AC-1801.31). Several people can run their own orchestrator on one Jira project, so each orchestrator
 * works only on the stories of its account. `story` is what the property of the issue says, `undefined` for a new issue.
 * - A story that the account added by name is its own, whoever is the assignee.
 * - A story with a record stays with the account that started it, because its work files are on that machine. So after a
 *   re-assignment the first orchestrator stops, and the new assignee does not take the story over.
 * - Else the assignee decides. The reporter and the person who added the label do not count.
 */
export function isMine(me: string, assignee: string | undefined, story: Tracked | undefined): boolean {
  if (story?.added === true) return story.owner === me;
  if (story?.recorded === true && story.owner !== me) return false;
  return assignee === me;
}
