import { errorMessage } from '@railhand/core-api';
import { hasGoodOutcome } from '../actions/outcomes.ts';
import type { ReadyUnit } from '../lead/types.ts';
import type { Engine } from './build.ts';
import { discardFailedOutcome } from './discard.ts';

/**
 * Writes `unit-start` or `unit-end` to the run log of the story. A gate run and the knowledge step have no `agent-run` event with
 * their unit ID, so only these events tell after a kill that they ran, and their restarts are counted (AC-703.1, AC-703.4).
 */
async function noteUnit(engine: Engine, unit: ReadyUnit, kind: 'unit-start' | 'unit-end'): Promise<void> {
  await engine
    .runLog(unit.storyKey)
    .append({ kind, storyKey: unit.storyKey, unit: unit.id })
    .catch((error: unknown) => {
      engine.logger.warn('The run log of a unit could not be written', { unit: unit.id, error: errorMessage(error) });
    });
}

/**
 * Runs the actions of a unit that the Team Lead started. It returns the systems of a unit that ended well, so a failed unit never
 * resets a circuit breaker (AC-703.6). A stopped unit is put into `discarded` and its failed outcome is removed.
 */
export async function runLaunchedUnit(engine: Engine, unit: ReadyUnit, signal: AbortSignal, discarded: Set<string>): Promise<string[]> {
  await noteUnit(engine, unit, 'unit-start');
  try {
    const report = await engine.executor.execute(unit.actions);
    if (signal.aborted) {
      discarded.add(unit.id);
      await discardFailedOutcome(engine.paths.storyDir(unit.storyKey), unit.id);
      return [];
    }
    // The executor reports no failed story for a failed agent run, so only the saved outcome tells that the unit ended well.
    return report.failedStories.length === 0 && (await hasGoodOutcome(engine.paths.storyDir(unit.storyKey), unit.id)) ? unit.needs : [];
  } catch (error) {
    engine.logger.error('A unit ended with an error', { unit: unit.id, error: errorMessage(error) });
    return [];
  } finally {
    await noteUnit(engine, unit, 'unit-end');
  }
}
