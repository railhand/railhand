import type {
  AddIssueResult,
  AuthProvider,
  AuthStep,
  AuthUser,
  ControlApi,
  FailureDetails,
  FailureRecord,
  ProcessStatus,
  QueueEntry,
  StorySummary,
  TrackerUser,
  WebUi,
} from '@railhand/core-api';
import { CallLog } from '../util/call-log.ts';

/** A `ControlApi` with empty answers. A test can replace a method. */
export class FakeControlApi implements ControlApi {
  readonly calls = new CallLog();
  killSwitch = false;

  listStories(filter: { owner?: string; attention?: boolean }): Promise<StorySummary[]> {
    this.calls.record('listStories', filter);
    return Promise.resolve([]);
  }

  queue(): Promise<QueueEntry[]> {
    this.calls.record('queue');
    return Promise.resolve([]);
  }

  listFailures(filter: { open?: boolean; story?: string; sinceHours?: number }): Promise<FailureRecord[]> {
    this.calls.record('listFailures', filter);
    return Promise.resolve([]);
  }

  getFailure(id: string): Promise<FailureDetails | undefined> {
    this.calls.record('getFailure', id);
    return Promise.resolve(undefined);
  }

  status(): Promise<ProcessStatus> {
    this.calls.record('status');
    return Promise.resolve({ startedAt: '2026-10-28T10:00:00Z', uptimeSeconds: 0, killSwitch: this.killSwitch, breakers: [], moduleChecks: [], lastPolls: [] });
  }

  addIssue(input: string, user: AuthUser): Promise<AddIssueResult> {
    this.calls.record('addIssue', input, user);
    return Promise.resolve({ message: `Added ${input}` });
  }

  act(key: string, action: 'check' | 'cancel' | 'resume', user: AuthUser): Promise<void> {
    this.calls.record('act', key, action, user);
    return Promise.resolve();
  }

  setKillSwitch(on: boolean, user: AuthUser): Promise<void> {
    this.calls.record('setKillSwitch', on, user);
    this.killSwitch = on;
    return Promise.resolve();
  }

  currentTrackerUser(user: AuthUser): Promise<TrackerUser | undefined> {
    this.calls.record('currentTrackerUser', user);
    return Promise.resolve({ id: user.id, name: user.name });
  }
}

/** An `AuthProvider` of kind `none`: everybody is the same local user. */
export class FakeAuthProvider implements AuthProvider {
  readonly id = 'none';
  readonly kind = 'none';
  readonly user: AuthUser = { id: 'local', name: 'Local user', groups: [] };

  begin(): Promise<AuthStep> {
    return Promise.resolve({ kind: 'redirect', url: '/', saved: {} });
  }

  complete(): Promise<AuthUser> {
    return Promise.resolve(this.user);
  }
}

/** A `WebUi` that only records `start` and `stop`. */
export class FakeWebUi implements WebUi {
  readonly calls = new CallLog();
  running = false;
  control: ControlApi | undefined;

  start(control: ControlApi, auth: AuthProvider): Promise<{ url: string }> {
    this.calls.record('start', auth.id);
    this.control = control;
    this.running = true;
    return Promise.resolve({ url: 'http://127.0.0.1:8787' });
  }

  stop(): Promise<void> {
    this.calls.record('stop');
    this.running = false;
    return Promise.resolve();
  }
}
