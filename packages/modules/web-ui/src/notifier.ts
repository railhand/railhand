import type { AuthUser, Clock, Notification, Notifier } from '@railhand/core-api';

/** The most notifications that the page keeps. */
export const MAX_NOTIFICATIONS = 100;
const MAX_TEXT = 300;

/** One notification as the page shows it. The Team Lead report is not kept. */
export interface PageNotification {
  time: string;
  kind: Notification['kind'];
  storyKey?: string;
  title: string;
  action: string;
  where: string;
  /** Identifiers of the people it is for. Empty means everybody. */
  recipients: { id: string; name: string; email?: string }[];
}

function cut(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}...` : text;
}

/** True when a notification is for this user (same id or e-mail, never the display name), or for nobody in particular. */
export function isFor(notification: PageNotification, user: AuthUser): boolean {
  if (notification.recipients.length === 0) return true;
  const email = user.email?.toLowerCase();
  return notification.recipients.some(
    (person) => person.id === user.id || (email !== undefined && person.email?.toLowerCase() === email),
  );
}

/** The notifier `web-ui`. It keeps the last 100 notifications in memory for the page. */
export class WebNotifier implements Notifier {
  readonly id = 'web-ui';
  readonly #clock: Clock;
  readonly #items: PageNotification[] = [];

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  notify(n: Notification): Promise<void> {
    this.#items.unshift({
      time: this.#clock.now().toISOString(),
      kind: n.kind,
      ...(n.storyKey === undefined ? {} : { storyKey: n.storyKey }),
      title: cut(n.title),
      action: cut(n.action),
      where: cut(n.where),
      recipients: n.recipients.map(({ id, name, email }) => ({ id, name, ...(email === undefined ? {} : { email }) })),
    });
    this.#items.length = Math.min(this.#items.length, MAX_NOTIFICATIONS);
    return Promise.resolve();
  }

  /** The newest notification first. */
  list(): PageNotification[] {
    return [...this.#items];
  }
}
