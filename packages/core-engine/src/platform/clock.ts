import { setTimeout as delay } from 'node:timers/promises';
import type { Clock } from '@railhand/core-api';

/** The real clock of the process (D-21). Only the CLI entry creates it. Logic gets a `Clock` and never calls `Date.now()`. */
export const realClock: Clock = {
  now: () => new Date(),
  async sleep(ms, signal) {
    await delay(ms, undefined, signal === undefined ? undefined : { signal });
  },
};
