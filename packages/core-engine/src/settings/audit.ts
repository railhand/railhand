import { errorMessage } from '@railhand/core-api';
import type { AuthUser } from '@railhand/core-api';
import type { RunLogEvent } from '../log/run-log.ts';

/** One audit event of a settings call (AC-214.8). It has no value of the draft and no value of a change. */
export interface SettingsAuditEvent {
  user: AuthUser;
  section: string;
  /** The action ID for `run`, `generate` or `save`. */
  action: string;
  result: 'done' | 'failed';
  /** The target file. */
  target: string;
  /** The changed config paths, joined with dots. */
  paths: string[];
}

/** What `createSettingsAudit` writes to: the process log. */
export interface AuditLog {
  append(event: RunLogEvent): Promise<void>;
}

/**
 * Makes the audit function of the settings host. It writes the event to the process log with `tool: settings`.
 * A failed write is reported through `onError` and never hides the result of the call.
 */
export function createSettingsAudit(deps: { log: AuditLog; onError(message: string): void }): (event: SettingsAuditEvent) => Promise<void> {
  return async (event) => {
    try {
      await deps.log.append({
        kind: 'audit',
        user: event.user.id,
        userName: event.user.name,
        tool: 'settings',
        section: event.section,
        action: event.action,
        target: event.target,
        paths: event.paths,
        result: event.result,
      });
    } catch (error) {
      deps.onError(`The audit event of the settings call could not be written: ${errorMessage(error)}`);
    }
  };
}
