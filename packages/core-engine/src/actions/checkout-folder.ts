import { releaseCheckout } from '../work/checkouts.ts';
import type { ReleaseResult } from '../work/checkouts.ts';
import type { ExecContext, ExecutorOptions } from './context.ts';

const NOOP_LOGGER = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };

/** The option `checkoutsDir` for the helpers of `work/checkouts.ts`, only when it is set (AC-803.7). */
export function checkoutsOf(options: Pick<ExecutorOptions, 'checkoutsDir'>): { checkoutsDir?: string } {
  return options.checkoutsDir === undefined ? {} : { checkoutsDir: options.checkoutsDir };
}

/**
 * Removes the checkout of a sub-task or of a review request when its work is safe on the remote (AC-803.3). A missing checkout is fine.
 * With `branch` (a part), a checkout on another branch is not the one of the part and is kept.
 */
export function releaseCheckoutOf(ctx: ExecContext, subTaskKey: string, branch?: string): Promise<ReleaseResult> {
  return releaseCheckout({ workDir: ctx.options.workDir, ...checkoutsOf(ctx.options), subTaskKey, ...(branch === undefined ? {} : { branch }), logger: ctx.options.logger ?? NOOP_LOGGER });
}
