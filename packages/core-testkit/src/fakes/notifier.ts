import type { Incident, LeadAdvisor, LeadDecision, Notification, Notifier } from '@railhand/core-api';
import { CallLog } from '../util/call-log.ts';

/** A `Notifier` that records every notification. Set `failWith` to make it fail, to test that a failing notifier is handled. */
export class FakeNotifier implements Notifier {
  readonly calls = new CallLog();
  readonly notifications: Notification[] = [];
  failWith: Error | undefined;
  readonly id: string;

  constructor(id = 'fake-notifier') {
    this.id = id;
  }

  notify(n: Notification): Promise<void> {
    this.calls.record('notify', n);
    if (this.failWith !== undefined) return Promise.reject(this.failWith);
    this.notifications.push(structuredClone(n));
    return Promise.resolve();
  }

  /** The notifications of one kind. */
  ofKind(kind: Notification['kind']): Notification[] {
    return this.notifications.filter((n) => n.kind === kind);
  }
}

/**
 * A `LeadAdvisor` that answers from a queue. Without a queued decision it chooses the first allowed action.
 * It records every incident.
 */
export class FakeAdvisor implements LeadAdvisor {
  readonly calls = new CallLog();
  readonly incidents: Incident[] = [];
  readonly id: string;
  readonly #queue: LeadDecision[] = [];

  constructor(id = 'fake-advisor') {
    this.id = id;
  }

  /** Adds a decision for the next call. */
  queue(decision: LeadDecision): void {
    this.#queue.push(decision);
  }

  advise(incident: Incident, signal: AbortSignal): Promise<LeadDecision> {
    this.calls.record('advise', incident);
    this.incidents.push(structuredClone(incident));
    if (signal.aborted) return Promise.reject(signal.reason as Error);
    const queued = this.#queue.shift();
    const decision = queued ?? { action: incident.allowedActions[0] ?? 'block', reason: 'Fake advice', report: 'Fake report' };
    return Promise.resolve(decision);
  }
}
