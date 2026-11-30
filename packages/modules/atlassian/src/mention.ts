import type { Notification, Notifier } from '@railhand/core-api';
import { commentDoc } from './jira/comment-doc.ts';
import type { JiraSession } from './jira/session.ts';

/** The Markdown of the comment of a notification. */
export function renderNotification(n: Notification): string {
  const where = /^https?:\/\//i.test(n.where) ? `[${n.where}](${n.where})` : `\`${n.where}\``;
  const lines = [`**${n.title}**`, '', `What to do: ${n.action}`, '', `Where: ${where}`];
  if (n.report !== undefined && n.report !== '') lines.push('', n.report);
  return lines.join('\n');
}

/**
 * The notifier `jira-mention` (AC-1805.2). It posts one comment on the Jira issue of the story for each notification.
 * The comment has a `mention` node for each recipient and a hidden marker `railhand:<key>:notify-<kind>-<time>`.
 * The marker only tells `readAnswers` that this comment is not an answer. It is not a key for a repeat check,
 * because a notification has no stable ID. So a notification is best effort: the call is sent once and is never
 * repeated inside the call, but a new attempt of the dispatcher can post a second comment.
 * A notification without a story has no issue, so it is only logged. A failed call throws, the dispatcher handles it.
 */
export class JiraMentionNotifier implements Notifier {
  readonly id = 'jira-mention';
  private readonly session: JiraSession;

  constructor(session: JiraSession) {
    this.session = session;
  }

  async notify(n: Notification): Promise<void> {
    const key = n.storyKey;
    if (key === undefined) {
      this.session.ctx.logger.debug('jira-mention: the notification has no story, so no comment was posted', { kind: n.kind });
      return;
    }
    const marker = `railhand:${key}:notify-${n.kind}-${String(this.session.ctx.clock.now().getTime())}`;
    const body = commentDoc({ markdown: renderNotification(n), mentions: n.recipients, marker });
    await this.session.client.jira('POST', `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { body: { body }, retries: 0 });
  }
}
