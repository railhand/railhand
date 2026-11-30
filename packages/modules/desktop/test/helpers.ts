import type { ExecOptions, ExecResult, ModuleContext } from '@railhand/core-api';
import { testModuleContext } from '@railhand/core-testkit';

/** One call of the fake process spawner. */
export interface ExecCall {
  command: string;
  args: string[];
  options: ExecOptions | undefined;
}

/** What the fake spawner does for a call: give a result, or fail like a missing program. */
export type ExecBehavior = (call: ExecCall) => ExecResult | Error;

export const OK: ExecResult = { exitCode: 0, stdout: '', stderr: '', timedOut: false };

export interface FakeExecContext {
  ctx: ModuleContext;
  calls: ExecCall[];
  logs: Awaited<ReturnType<typeof testModuleContext>>['logs'];
}

/**
 * A module context whose `exec` is a fake process spawner. No test starts a real program,
 * so no test shows a real notification.
 */
export async function fakeExecContext(behavior: ExecBehavior = () => OK): Promise<FakeExecContext> {
  const base = await testModuleContext({ moduleId: 'desktop' });
  const calls: ExecCall[] = [];
  const ctx: ModuleContext = {
    ...base,
    exec(command, args, options) {
      const call: ExecCall = { command, args, options };
      calls.push(call);
      const outcome = behavior(call);
      return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
    },
  };
  return { ctx, calls, logs: base.logs };
}

/** The environment that a call got. */
export function envOf(call: ExecCall): Record<string, string> {
  return call.options?.env ?? {};
}

/** The first call. The test fails when there is none. */
export function firstCall(calls: ExecCall[]): ExecCall {
  const [call] = calls;
  if (call === undefined) throw new Error('Expected one exec call, got none');
  return call;
}
