import type { ErrorKind, GateId, GateStatus } from '@railhand/core-api';
import { worstStatus } from './types.ts';
import type { CheckResult, GateResult } from './types.ts';

/** The names of the gates (quality-gates section 1). */
export const GATE_NAMES: Record<GateId, string> = {
  0: 'Definition of Ready',
  1: 'Story spec',
  2: 'Static analysis',
  3: 'Build and tests',
  4: 'Architecture',
  5: 'Safety',
  6: 'AI code review',
};

/** The reason of a check or gate that has no command (AC-401.2). */
export const NO_COMMAND = 'no command in profile';

/** Extra fields of a gate result. */
export type GateExtras = Partial<Omit<GateResult, 'gate' | 'name' | 'status' | 'command' | 'durationMs' | 'excerpt' | 'reason' | 'checks'>>;

/** The first non-empty excerpt of the checks that did not pass. */
function failedExcerpt(excerpts: readonly string[]): string {
  return excerpts.find((entry) => entry !== '') ?? '';
}

/**
 * Makes the gate result from its checks. The status is the worst status of the checks (`ERROR`, `FAILED`, `NOT_VERIFIED`, `PASSED`).
 * The reason lists the checks that did not pass. `excerpts` hold the log excerpt of each check, in the order of `checks`.
 */
export function gateFromChecks(gate: GateId, checks: readonly CheckResult[], durationMs: number, excerpts: readonly string[] = [], extras: GateExtras = {}): GateResult {
  const status = worstStatus(checks.map((check) => check.status));
  const open = checks.filter((check) => check.status !== 'PASSED');
  const reason = open.length === 0 ? 'all checks passed' : open.map((check) => `${check.id}: ${check.reason}`).join('. ');
  const worst = checks.map((check, index) => ({ check, excerpt: excerpts[index] ?? '' })).filter((entry) => entry.check.status === status);
  const exitCode = worst.find((entry) => entry.check.exitCode !== undefined)?.check.exitCode;
  const errorKind: ErrorKind | undefined = status === 'ERROR' ? 'transient' : undefined;
  return {
    gate,
    name: GATE_NAMES[gate],
    status,
    command: checks.flatMap((check) => (check.command === undefined ? [] : [check.command])).join(', '),
    ...(exitCode === undefined ? {} : { exitCode }),
    durationMs,
    excerpt: failedExcerpt(worst.map((entry) => entry.excerpt)),
    reason,
    checks: [...checks],
    ...(errorKind === undefined ? {} : { errorKind }),
    ...extras,
  };
}

/** A gate result with one status and one reason, and no checks. */
export function simpleGate(gate: GateId, status: GateStatus, reason: string, extras: GateExtras = {}): GateResult {
  return {
    gate,
    name: GATE_NAMES[gate],
    status,
    command: '',
    durationMs: 0,
    excerpt: '',
    reason,
    checks: [],
    ...(status === 'ERROR' ? { errorKind: 'transient' as const } : {}),
    ...extras,
  };
}
