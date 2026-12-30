import type { CommandIo } from '@railhand/core-api';
import { knowledgeCommand } from '../commands/knowledge.ts';
import type { KnowledgeCommandDeps } from '../commands/knowledge.ts';
import { RequestLater } from '../work/requests.ts';
import type { Engine } from './build.ts';

/**
 * Runs `knowledge refresh` or `knowledge clear` of a request file inside a tick.
 *
 * A refresh runs agents, so it is a running unit: the kill switch and the end of the process abort it, and it does not start while
 * one of them is on (AC-703.7). A `clear` waits for the running knowledge step of the repository. It stays in `requests/` for a
 * later tick, so the tick is not blocked.
 */
export async function runQueuedKnowledge(engine: Engine, args: string[], deps: KnowledgeCommandDeps, io: CommandIo, stopping: boolean): Promise<number> {
  const [sub, name] = args;
  if (name === undefined) return knowledgeCommand(args, deps, io);
  if (sub === 'clear' && engine.mutex.isBusy(name)) throw new RequestLater(`A knowledge step of ${name} runs`);
  if (sub !== 'refresh') return knowledgeCommand(args, deps, io);
  if (engine.leadCfg.killSwitch || stopping) {
    io.err(`The refresh of ${name} did not start, because the kill switch is on or the process stops. Run it again later.`);
    return 1;
  }
  const id = `knowledge-${name}:refresh`;
  const startedAt = engine.options.clock.now().toISOString();
  const { signal } = engine.running.begin({ id, storyKey: `knowledge-${name}`, agent: true, needs: [engine.core.modules.agent], startedAt });
  try {
    return await knowledgeCommand(args, { ...deps, signal }, io);
  } finally {
    engine.running.end(id);
  }
}
