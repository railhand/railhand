/** The environment variable that turns the kill hook on (test-strategy section 3). */
export const KILL_VARIABLE = 'RAILHAND_TEST_KILL_AFTER_WRITE';

/** The exit code of a process that was killed: `128 + 9` (SIGKILL). */
export const KILL_EXIT_CODE = 137;

/** What the hook reads from an action. */
interface HookAction {
  kind: string;
  idempotencyKey?: unknown;
}

/** Options of the hook, for tests. */
export interface KillHookOptions {
  env?: NodeJS.ProcessEnv;
  /** The way to stop the process. The default is `process.exit`. */
  exit?: (code: number) => void;
}

let writes = 0;

/** The number of actions with an `idempotencyKey` that ran in this process while the hook was on. */
export function writesSoFar(): number {
  return writes;
}

/** Sets the counter to 0. Only the tests of the hook use it. */
export function resetKillHook(): void {
  writes = 0;
}

/**
 * The kill hook for the end-to-end tests (test-strategy section 3). The executor calls it after each action.
 * WHEN the variable `RAILHAND_TEST_KILL_AFTER_WRITE` is set to a number `n`, the process exits with code 137 right after
 * the `n`-th action with an `idempotencyKey` (an external write). Without the variable, or with a value that is not a positive
 * whole number, the hook does nothing.
 */
export function killAfterWrite(action: HookAction, options: KillHookOptions = {}): void {
  const env = options.env ?? process.env;
  const limit = Number(env[KILL_VARIABLE] ?? '');
  if (!Number.isInteger(limit) || limit < 1) return;
  if (typeof action.idempotencyKey !== 'string' || action.idempotencyKey === '') return;
  writes += 1;
  if (writes >= limit) (options.exit ?? process.exit)(KILL_EXIT_CODE);
}
