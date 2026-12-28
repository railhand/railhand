import { createStoryCleanup } from '../work/cleanup.ts';
import type { StoryCleanup } from '../work/cleanup.ts';
import type { Engine } from './build.ts';

/** The cleanup of finished stories (FR-816) with the state store, the running units and the logger of the engine. */
export function storyCleanupOf(engine: Engine, signal: AbortSignal): StoryCleanup {
  const { enabled, afterDays } = engine.core.cleanup;
  return createStoryCleanup({
    workDir: engine.core.workDir,
    enabled,
    afterDays,
    clock: engine.options.clock,
    masker: engine.masker,
    loadRecord: (key) => engine.adapters.state.load(key),
    runningStories: () => engine.running.list().map((unit) => unit.storyKey),
    logger: engine.logger,
    signal,
  });
}
