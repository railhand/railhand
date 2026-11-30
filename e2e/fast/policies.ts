import type { Policy } from '../harness/flow.ts';

/** The answer of the person to the question of the feature scenarios. */
export const ROUNDING_ANSWER = 'Round down to a whole cent';

/** The person of TC-2201: answers the round, approves, and the bot opens one thread on pull request 1. */
export const FEATURE_POLICY = (): Policy => ({
  answers: [ROUNDING_ANSWER],
  threads: { 1: { path: 'src/discount.js', line: 10, body: 'Please check that the percent is from 0 to 100.' } },
});
