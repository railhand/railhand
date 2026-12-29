import { join } from 'node:path';
import { errorMessage } from '@railhand/core-api';
import type { StoryRecord } from '@railhand/core-api';
import { startUnitId } from '../engine/tick.ts';
import { isDir } from '../platform/files.ts';
import type { RunUnitAction } from '../workflow/actions.ts';
import { CODE_UNITS } from '../workflow/code-steps.ts';
import { subTaskKeyOf } from '../workflow/ids.ts';
import type { ExecContext } from './context.ts';
import { findPart } from './part-env.ts';

/**
 * Installs the dependencies of a part checkout before an agent changes code there (AC-401.6), so the agent can build and test.
 * A failure does not stop the agent: the agent may be able to repair the cause, and the gates run the command again and report it.
 */
export async function installForAgent(ctx: ExecContext, record: StoryRecord, action: RunUnitAction): Promise<void> {
  const { partNumber, promptId } = action;
  const { repository } = record;
  if (partNumber === undefined || repository === undefined || !CODE_UNITS.includes(promptId)) return;
  const checkout = ctx.paths.checkoutDir(subTaskKeyOf(record.key, findPart(record, partNumber)));
  if (!(await isDir(join(checkout, '.git')))) return;
  const signal = ctx.options.signalOf?.(startUnitId(action));
  const warn = (reason: string): void => ctx.options.logger?.warn('The install before the agent failed', { storyKey: record.key, part: partNumber, reason });
  try {
    const reason = await ctx.services.gates.install?.({ repository, checkout, ...(signal === undefined ? {} : { signal }) });
    if (reason !== undefined) warn(reason);
  } catch (error) {
    warn(errorMessage(error));
  }
}
