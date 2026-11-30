import { analysisContext } from './context-files.ts';
import type { KnowledgeFile, KnowledgeStore } from './files.ts';
import { prepareProfile, saveCoreFile } from './save.ts';
import type { CoreKind, KnowledgeContext } from './types.ts';

/** The result of an analysis: the kinds that were saved and a message for each kind that was not. */
export interface AnalysisOutcome {
  saved: CoreKind[];
  failed: Partial<Record<CoreKind, string>>;
}

function inventorySummary(ctx: KnowledgeContext): string {
  const { inventory } = ctx;
  return JSON.stringify({ sourceCommit: inventory.sourceCommit, extensions: inventory.extensions, inputs: inventory.inputs.map((input) => ({ path: input.path, category: input.category })) }, null, 2);
}

/**
 * Runs `analyze-repository` (AC-503.1) and saves the files of the `missing` kinds. The files that exist stay.
 * The difference lines go to `## Differences` of `profile.md` (AC-503.2). A kind that fails the checks is not saved (AC-505.3).
 */
export async function analyzeRepository(ctx: KnowledgeContext, store: KnowledgeStore, missing: readonly CoreKind[], existing: ReadonlyMap<CoreKind, KnowledgeFile>): Promise<AnalysisOutcome> {
  const outcome: AnalysisOutcome = { saved: [], failed: {} };
  const run = await ctx.units.analyze({
    storyKey: ctx.story.key,
    repository: ctx.repo.name,
    round: 1,
    sourceDir: ctx.sourceDir,
    variables: { repoKnowledge: inventorySummary(ctx) },
    contextFiles: await analysisContext(ctx, store),
    ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
  });
  if (!run.ok) {
    for (const kind of missing) outcome.failed[kind] = run.message;
    return outcome;
  }
  for (const kind of missing) {
    const content = kind === 'profile' ? prepareProfile(run.result[kind], run.result.differences) : run.result[kind];
    const saved = await saveCoreFile(ctx, store, kind, content, existing.get(kind));
    if (saved.ok) outcome.saved.push(kind);
    else outcome.failed[kind] = saved.message;
  }
  return outcome;
}
