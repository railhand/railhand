import { assertNever } from '@railhand/core-api';
import { applyAsk, applyRelease, applyResolve } from '../lead/apply-failure.ts';
import { applyBlock } from '../lead/apply-block.ts';
import { applyBreaker, applyCloseRecord, applyNote, applyRestart, applyStopRun, applyWait } from '../lead/apply-misc.ts';
import type { LeadActionAction } from '../workflow/actions.ts';
import type { ExecContext } from './context.ts';

/**
 * Runs one action of the Team Lead (`ExecutableLeadAction`, team-lead section 3.3): saves a decision before it runs (AC-704.7),
 * saves a due time, blocks a story or a part, stops a run, counts a restart and notifies people.
 * Each kind has one `case`, and the `switch` ends with `assertNever`. A `start` is not here: `leadToActions` turns it into the actions of its unit.
 */
export function runLeadAction(ctx: ExecContext, wrapper: LeadActionAction): Promise<void> {
  const { action } = wrapper;
  switch (action.type) {
    case 'resolve':
      return applyResolve(ctx, action);
    case 'ask':
      return applyAsk(ctx, action);
    case 'release':
      return applyRelease(ctx, action);
    case 'block':
      return applyBlock(ctx, action);
    case 'restart':
      return applyRestart(ctx, action);
    case 'stop-run':
      return applyStopRun(ctx, action);
    case 'wait':
      return applyWait(ctx, action);
    case 'breaker':
      return applyBreaker(ctx, action);
    case 'note':
      return applyNote(ctx, action);
    case 'close-record':
      return applyCloseRecord(ctx, action);
    default:
      return assertNever(action);
  }
}
