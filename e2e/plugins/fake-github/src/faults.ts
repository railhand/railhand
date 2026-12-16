import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { OrchError } from '@railhand/core-api';
import type { CodeHost } from '@railhand/core-api';

/** The content of `faults.json` in the data folder: the next calls of the code host fail with a transient error. */
export interface Faults {
  /** How many of the next calls fail. */
  failNext: number;
  /** The `Retry-After` of the error, in milliseconds. Default 1000. */
  retryAfterMs?: number;
}

/** The error of an injected fault. `code-host` is the system name that the Team Lead uses for the knowledge step (AC-703.6). */
function faultError(retryAfterMs: number): OrchError {
  return new OrchError('transient', 'The fake code host is not available (an injected fault of the test)', { system: 'code-host', httpStatus: 503, retryAfterMs });
}

/** Takes one failure from `faults.json`. Returns the error to throw, or `undefined` when no failure is left. */
export function takeFault(file: string): OrchError | undefined {
  let faults: Faults;
  try {
    faults = JSON.parse(readFileSync(file, 'utf8')) as Faults;
  } catch {
    return undefined;
  }
  if (faults.failNext <= 0) {
    rmSync(file, { force: true });
    return undefined;
  }
  writeFileSync(file, `${JSON.stringify({ ...faults, failNext: faults.failNext - 1 })}\n`);
  return faultError(faults.retryAfterMs ?? 1000);
}

/**
 * Wraps a code host so that each call first takes a failure from `faults.json` (test-strategy TC-2204: transient errors of
 * an external system). Without the file nothing changes. `parsePullRequestUrl` and `parseRepositoryUrl` are pure functions and never fail.
 */
export function withFaults(host: CodeHost, file: string): CodeHost {
  return new Proxy(host, {
    get(target, name, receiver): unknown {
      const value = Reflect.get(target, name, receiver) as unknown;
      if (typeof value !== 'function') return value;
      if (name === 'parsePullRequestUrl' || name === 'parseRepositoryUrl') return (value as (...inner: unknown[]) => unknown).bind(target);
      return (...args: unknown[]): Promise<unknown> => {
        const fault = takeFault(file);
        if (fault !== undefined) return Promise.reject(fault);
        return Promise.resolve((value as (...inner: unknown[]) => unknown).apply(target, args));
      };
    },
  });
}
