import type { StateStore } from '@railhand/core-api';
import { leadHintFor } from '../lead/apply-decision.ts';
import type { RunningUnit } from '../lead/types.ts';
import { formatUnitId } from '../runs/unit-id.ts';
import type { UnitInput, UnitResult } from '../runs/types.ts';
import type { UnitService } from './services.ts';

/** What the registry keeps about a running unit. */
export interface RunningEntry extends RunningUnit {
  controller: AbortController;
}

/**
 * The units that run now. Each one has an `AbortController`, so the kill switch (AC-703.7) and `cancel` (AC-318.1) can stop it.
 * The Team Lead reads the list as `snapshot.running`.
 */
export class RunningUnits {
  readonly #entries = new Map<string, RunningEntry>();

  /** Registers a unit and returns its controller. */
  begin(unit: RunningUnit): AbortController {
    const controller = new AbortController();
    this.#entries.set(unit.id, { ...unit, controller });
    return controller;
  }

  end(id: string): void {
    this.#entries.delete(id);
  }

  has(id: string): boolean {
    return this.#entries.has(id);
  }

  signalOf(id: string): AbortSignal | undefined {
    return this.#entries.get(id)?.controller.signal;
  }

  get size(): number {
    return this.#entries.size;
  }

  list(): RunningUnit[] {
    return [...this.#entries.values()].map((entry) => ({ id: entry.id, storyKey: entry.storyKey, agent: entry.agent, needs: entry.needs, ...(entry.local === true ? { local: true } : {}), ...(entry.partNumber === undefined ? {} : { partNumber: entry.partNumber }), ...(entry.startedAt === undefined ? {} : { startedAt: entry.startedAt }) }));
  }

  /** Stops one unit. */
  stop(id: string): boolean {
    const entry = this.#entries.get(id);
    entry?.controller.abort(new Error('The unit was stopped'));
    return entry !== undefined;
  }

  /** Stops the units of a story, or of one part of it. Returns the IDs. */
  stopStory(storyKey: string, partNumber?: number): string[] {
    const stopped: string[] = [];
    for (const entry of this.#entries.values()) {
      if (entry.storyKey !== storyKey || (partNumber !== undefined && entry.partNumber !== partNumber)) continue;
      entry.controller.abort(new Error('The unit was stopped'));
      stopped.push(entry.id);
    }
    return stopped;
  }

  /** Stops all units. */
  stopAll(): string[] {
    return [...this.#entries.keys()].filter((id) => this.stop(id));
  }
}

/**
 * The keys of the commands `knowledge refresh` (`knowledge-<repository>`) and `best-practices update` (`best-practices-<technology>`).
 * They name a run, not a story, so no tracker has a record for them, and a tracker such as `markdown` refuses them (AC-510.5).
 * A key of a story never starts with a lowercase word and a dash.
 */
const COMMAND_KEY = /^(?:knowledge|best-practices)-/;

/**
 * The `UnitService` of the executor. It adds the hint of the Team Lead as the variable `leadHint` (AC-704.3) and the signal
 * of the running unit, so a kill stops the agent run. The base service is `UnitRunner` or a test double.
 */
export function createUnitService(base: UnitService, state: StateStore, running: RunningUnits): UnitService {
  return {
    async run(input: UnitInput): Promise<UnitResult> {
      const id = formatUnitId(input);
      const record = COMMAND_KEY.test(input.storyKey) ? undefined : await state.load(input.storyKey);
      const hint = record === undefined ? undefined : leadHintFor(record, id);
      const signal = input.signal ?? running.signalOf(id);
      const variables = hint === undefined || input.variables.leadHint !== undefined ? input.variables : { ...input.variables, leadHint: hint };
      return base.run({ ...input, variables, ...(signal === undefined ? {} : { signal }) });
    },
  };
}
