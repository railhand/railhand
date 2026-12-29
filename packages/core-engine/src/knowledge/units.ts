import type { OutputSchemaId } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import { resultAs } from '../runs/result.ts';
import type { OutputOf, UnitInput, UnitResult } from '../runs/types.ts';
import type { KnowledgeUnits, UnitCall, UnitOutcome } from './types.ts';

/** The part of `UnitRunner` that the knowledge step uses. */
export interface UnitRunLike {
  run(input: UnitInput): Promise<UnitResult>;
}

/** Settings of the real units. */
export interface KnowledgeUnitsOptions {
  /** The folder that holds `logs/agents/` for a story key, for example the story folder. */
  baseDirOf(storyKey: string): string;
}

/**
 * The four agent runs of the knowledge step on top of the `UnitRunner` (T-05).
 * A failed run or a caller mistake gives `{ ok: false, message }`, so the service can use the old file (FR-511).
 */
export function createKnowledgeUnits(runner: UnitRunLike, options: KnowledgeUnitsOptions): KnowledgeUnits {
  async function run<K extends OutputSchemaId>(promptId: string, schema: K, call: UnitCall & { checkResult?: (result: OutputOf<K>) => readonly string[] }): Promise<UnitOutcome<OutputOf<K>>> {
    const check = call.checkResult;
    try {
      const outcome = await runner.run({
        storyKey: call.storyKey,
        promptId,
        round: call.round,
        variables: call.variables,
        baseDir: options.baseDirOf(call.storyKey),
        ...(call.sourceDir === undefined ? {} : { checkout: call.sourceDir }),
        ...(call.contextFiles === undefined ? {} : { contextFiles: call.contextFiles }),
        ...(call.profileEnv === undefined ? {} : { profileEnv: call.profileEnv }),
        ...(call.signal === undefined ? {} : { signal: call.signal }),
        // The runner calls this only with a result that passed the schema of `schema`.
        ...(check === undefined ? {} : { checkResult: (value: unknown) => check(value as OutputOf<K>) }),
      });
      if (!outcome.ok) {
        const refused = outcome.refusedResult === undefined ? {} : { refusedResult: outcome.refusedResult as OutputOf<K> };
        return { ok: false, message: `${promptId} failed (${outcome.outcome}): ${outcome.error.message}`, error: outcome.error, ...refused };
      }
      return { ok: true, result: resultAs(outcome, schema) };
    } catch (error) {
      return { ok: false, message: `${promptId} could not run: ${errorMessage(error)}` };
    }
  }
  return {
    analyze: (call) => run('analyze-repository', 'repo-knowledge', call),
    refresh: (call) => run('refresh-knowledge', 'knowledge-refresh', call),
    fixProfile: (call) => run('fix-profile', 'knowledge-refresh', call),
    updateBestPractices: (call) => run('update-best-practices', 'best-practices-update', call),
  };
}
