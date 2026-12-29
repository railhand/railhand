import { overridesContext } from './context-files.ts';
import type { KnowledgeFile, KnowledgeStore } from './files.ts';
import { parseDocument, renderDocument } from './frontmatter.ts';
import { inputsOf } from './inventory.ts';
import { isoSeconds, KIND_CATEGORIES } from './kinds.ts';
import { inputsHashFor, prepareProfile, promptLimitKb, saveCoreFile, saveProblems, withChangeLog } from './save.ts';
import type { KnowledgeRefresh } from '@railhand/core-api';
import type { CoreKind, KnowledgeContext } from './types.ts';

/** The result of one refresh. A failure keeps the old file (FR-511). */
export type RefreshOutcome = { ok: true; changed: boolean } | { ok: false; message: string };

function inputPaths(ctx: KnowledgeContext, kind: CoreKind): string[] {
  const categories = KIND_CATEGORIES[kind];
  const now = inputsOf(ctx.inventory, categories).map((input) => input.path);
  const before = ctx.previous === undefined ? [] : inputsOf(ctx.previous, categories).map((input) => input.path);
  return [...new Set([...now, ...before])].sort();
}

/** Sets `validated`, `sourceCommit` and `inputsHash` only. `updated` and the content stay (AC-507.2). */
async function touch(ctx: KnowledgeContext, store: KnowledgeStore, kind: CoreKind, file: KnowledgeFile): Promise<void> {
  const doc = parseDocument(file.text);
  if (doc === undefined || file.meta === undefined) return;
  const data = { ...doc.data, validated: isoSeconds(ctx.clock.now()), sourceCommit: ctx.commit, inputsHash: inputsHashFor(ctx, kind) };
  await store.write(file.name, renderDocument(data, doc.body));
}

/** The text that a changed refresh saves, or `undefined` when the result has no content. */
function refreshedText(ctx: KnowledgeContext, kind: CoreKind, result: KnowledgeRefresh): string | undefined {
  if (result.content === undefined || result.content.trim() === '') return undefined;
  const logged = withChangeLog(result.content, ctx, result.changeLogLine);
  return kind === 'profile' ? prepareProfile(logged, []) : logged;
}

/**
 * The problems that give a refresh its one repair run (AC-507.4, AC-601.3). Only what would refuse the save is listed:
 * a second failure loses the whole refresh, so a version that is a phrase is left to the merge (AC-509.6).
 */
function refreshProblems(ctx: KnowledgeContext, kind: CoreKind, file: KnowledgeFile, result: KnowledgeRefresh): string[] {
  const text = result.changed ? refreshedText(ctx, kind, result) : undefined;
  return text === undefined ? [] : saveProblems(ctx, kind, text, file);
}

/**
 * Runs `refresh-knowledge` for an expired file (AC-507.1) and applies the result:
 * `changed: false` touches the time fields only, `changed: true` saves the new content and archives the old one (AC-507.3).
 */
export async function refreshFile(ctx: KnowledgeContext, store: KnowledgeStore, kind: CoreKind, file: KnowledgeFile): Promise<RefreshOutcome> {
  const paths = inputPaths(ctx, kind);
  const from = file.meta?.sourceCommit ?? ctx.commit;
  const history = await ctx.git.history(ctx.sourceDir, from, ctx.commit, paths);
  const changes = [`Added input files: ${history.added.join(', ') || 'none'}`, `Deleted input files: ${history.deleted.join(', ') || 'none'}`].join('\n');
  const run = await ctx.units.refresh({
    storyKey: ctx.story.key,
    repository: ctx.repo.name,
    round: 1,
    sourceDir: ctx.sourceDir,
    variables: { currentFile: file.text, gitLog: history.log, diff: history.diff, maxFileKb: promptLimitKb(ctx.options.config.knowledge.maxFileKb) },
    contextFiles: [{ name: 'input-file-changes.txt', content: `${changes}\n` }, ...(await overridesContext(store))],
    checkResult: (result) => refreshProblems(ctx, kind, file, result),
    ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
  });
  if (!run.ok) return { ok: false, message: run.message };
  if (!run.result.changed) {
    await touch(ctx, store, kind, file);
    return { ok: true, changed: false };
  }
  const text = refreshedText(ctx, kind, run.result);
  if (text === undefined) return { ok: false, message: `refresh-knowledge said changed for ${file.name} but gave no content` };
  const saved = await saveCoreFile(ctx, store, kind, text, file);
  return saved.ok ? { ok: true, changed: true } : { ok: false, message: saved.message };
}
