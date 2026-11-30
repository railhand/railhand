import type { RunningUnit } from '../lead/types.ts';
import type { Action } from '../workflow/actions.ts';
import { META } from './action-meta.ts';
import { partOf } from './instant-failures.ts';
import type { ExecContext } from './context.ts';

/** The slots of `limits.maxParallelRuns`. `begin` gives `undefined` when no slot is free. */
export interface ExecSlots {
  begin(unit: RunningUnit): unknown;
  end(id: string): void;
}

/** What `takeSlot` found. `release` gives the slot back. `reason` is set when the action must wait. */
export interface SlotResult {
  reason?: string;
  release: () => void;
}

const NONE: SlotResult = { release: () => undefined };

/** Takes a slot for a heavy action, or tells why it waits (kill switch on, or no free slot). Other actions need no slot. */
export function takeSlot(ctx: ExecContext, action: Action, storyKey: string): SlotResult {
  if (META[action.kind].heavy !== true) return NONE;
  if (ctx.options.lead?.cfg.killSwitch === true) return { reason: 'The kill switch is on', release: NONE.release };
  const { slots } = ctx.options;
  if (slots === undefined) return NONE;
  const part = partOf(action);
  const id = `${storyKey}${part === undefined ? '' : `-${String(part).padStart(2, '0')}`}:${action.kind}:slot`;
  const taken = slots.begin({ id, storyKey, agent: false, needs: ['code-host'], startedAt: ctx.clock.now().toISOString(), ...(part === undefined ? {} : { partNumber: part }) });
  if (taken === undefined) return { reason: 'All slots of limits.maxParallelRuns are in use', release: NONE.release };
  return {
    release: () => {
      slots.end(id);
    },
  };
}
