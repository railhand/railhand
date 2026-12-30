import { errorMessage } from '@railhand/core-api';
import { readOutcomes } from '../actions/outcomes.ts';
import type { ReadyUnit } from '../lead/types.ts';
import type { Engine } from './build.ts';
import { discardFailedOutcome } from './discard.ts';

/** True when the unit saved a good outcome. The executor also reports no failed story for a failed agent run, so only the outcome tells. */
async function endedWell(engine: Engine, unit: ReadyUnit): Promise<boolean> {
  const outcomes = await readOutcomes(engine.paths.storyDir(unit.storyKey));
  return outcomes.some((outcome) => outcome.id === unit.id && outcome.ok);
}

/**
 * Runs the actions of a unit that the Team Lead started. It returns the systems of a unit that ended well, so a failed unit never
 * resets a circuit breaker (AC-703.6). A stopped unit is put into `discarded` and its failed outcome is removed.
 */
export async function runLaunchedUnit(engine: Engine, unit: ReadyUnit, signal: AbortSignal, discarded: Set<string>): Promise<string[]> {
  try {
    const report = await engine.executor.execute(unit.actions);
    if (signal.aborted) {
      discarded.add(unit.id);
      await discardFailedOutcome(engine.paths.storyDir(unit.storyKey), unit.id);
      return [];
    }
    return report.failedStories.length === 0 && (await endedWell(engine, unit)) ? unit.needs : [];
  } catch (error) {
    engine.logger.error('A unit ended with an error', { unit: unit.id, error: errorMessage(error) });
    return [];
  }
}
