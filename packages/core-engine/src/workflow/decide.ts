import type { StoryRecord } from '@railhand/core-api';
import type { Action } from './actions.ts';
import { statusSyncs } from './status-sync.ts';
import { decideStory } from './story-steps.ts';
import type { Observation, WorkflowConfig } from './types.ts';

export { decideStart } from './start-step.ts';

/**
 * The pure decision function (FR-301). It does no I/O and gives the same actions for the same input.
 * It never changes its arguments. A new start request is handled by `decideStart`, because the story has no record yet.
 */
export function decide(record: StoryRecord, obs: Observation, cfg: WorkflowConfig, now: Date): Action[] {
  const actions = decideStory({ record, obs, cfg, now });
  return [...actions, ...statusSyncs(record, actions)];
}
