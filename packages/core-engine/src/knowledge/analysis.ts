import type { OrchError, RepoKnowledge } from '@railhand/core-api';
import { analysisContext } from './context-files.ts';
import type { KnowledgeFile, KnowledgeStore } from './files.ts';
import { checkCoreContent, prepareProfile, promptLimitKb, saveCoreFile } from './save.ts';
import type { CoreKind, KnowledgeContext } from './types.ts';

/** The result of an analysis: the kinds that were saved and a message for each kind that was not. */
export interface AnalysisOutcome {
  saved: CoreKind[];
  failed: Partial<Record<CoreKind, string>>;
  /** Set when `analyze-repository` failed with a `transient` error so a missing profile is retried by the Team Lead (AC-511.2). */
  transientError?: OrchError;
}

function inventorySummary(ctx: KnowledgeContext): string {
  const { inventory } = ctx;
  return JSON.stringify({ sourceCommit: inventory.sourceCommit, extensions: inventory.extensions, inputs: inventory.inputs.map((input) => ({ path: input.path, category: input.category })) }, null, 2);
}

function contentOf(result: RepoKnowledge, kind: CoreKind): string {
  return kind === 'profile' ? prepareProfile(result.profile, result.differences) : result[kind];
}

/**
 * Runs `analyze-repository` (AC-503.1) and saves the files of the `missing` kinds. The files that exist stay.
 * The difference lines go to `## Differences` of `profile.md` (AC-503.2). A kind that fails the checks is not saved (AC-505.3).
 * The checks of a save also run before the unit ends, so a problem gets the one repair run with the problems as errors (AC-503.3).
 * When the repair run ends and its result is still not valid, the save of each kind decides, so only a bad kind is lost (D-96).
 */
export async function analyzeRepository(ctx: KnowledgeContext, store: KnowledgeStore, missing: readonly CoreKind[], existing: ReadonlyMap<CoreKind, KnowledgeFile>): Promise<AnalysisOutcome> {
  const outcome: AnalysisOutcome = { saved: [], failed: {} };
  const run = await ctx.units.analyze({
    storyKey: ctx.story.key,
    repository: ctx.repo.name,
    round: 1,
    sourceDir: ctx.sourceDir,
    variables: { repoKnowledge: inventorySummary(ctx), maxFileKb: promptLimitKb(ctx.options.config.knowledge.maxFileKb) },
    contextFiles: await analysisContext(ctx, store),
    checkResult: (result) => missing.flatMap((kind) => checkCoreContent(ctx, kind, contentOf(result, kind), existing.get(kind)).map((message) => `${kind}: ${message}`)),
    ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
  });
  let result: RepoKnowledge;
  if (run.ok) result = run.result;
  else if (run.refusedResult !== undefined) result = run.refusedResult;
  else {
    for (const kind of missing) outcome.failed[kind] = run.message;
    if (run.error?.kind === 'transient') outcome.transientError = run.error;
    return outcome;
  }
  for (const kind of missing) {
    const saved = await saveCoreFile(ctx, store, kind, contentOf(result, kind), existing.get(kind));
    if (saved.ok) outcome.saved.push(kind);
    else outcome.failed[kind] = saved.message;
  }
  return outcome;
}
