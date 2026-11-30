import { appendChangeLog, parseDocument, renderDocument, setSection, withMeta } from './frontmatter.ts';
import { checkBeforeSave, describeFindings } from './checks.ts';
import type { KnowledgeFile, KnowledgeStore } from './files.ts';
import { inputsHashOf } from './inventory.ts';
import { isoSeconds, KIND_CATEGORIES } from './kinds.ts';
import type { CoreKind, KnowledgeContext, KnowledgeMeta } from './types.ts';

/** The result of a save. A failed check is not an exception (AC-505.3). */
export type SaveResult = { ok: true; updated: string } | { ok: false; message: string };

/** The `inputsHash` of a core file. */
export function inputsHashFor(ctx: Pick<KnowledgeContext, 'inventory'>, kind: CoreKind): string {
  return inputsHashOf(ctx.inventory, KIND_CATEGORIES[kind]);
}

/** Sets `verified: false` in the front matter, and adds the section `## Differences` when the analysis found differences (AC-503.2). */
export function prepareProfile(content: string, differences: readonly string[]): string {
  const doc = parseDocument(content) ?? { data: {}, body: content };
  const body = differences.length === 0 ? doc.body : setSection(doc.body, 'Differences', differences.map((line) => `- ${line}`).join('\n'));
  return renderDocument({ ...doc.data, verified: false }, body);
}

/** Adds a change log line `<date>: <text>` to the content, when the text has a change log section. */
export function withChangeLog(content: string, ctx: Pick<KnowledgeContext, 'clock'>, line: string | undefined): string {
  const doc = parseDocument(content);
  if (doc === undefined || line === undefined || line.trim() === '') return content;
  return renderDocument(doc.data, appendChangeLog(doc.body, `${isoSeconds(ctx.clock.now()).slice(0, 10)}: ${line.trim()}`));
}

/** The keys that the agent owns in a file: it may change or remove them. Every other key of the old file stays when the agent leaves it out. */
const AGENT_KEYS = ['commands', 'env', 'tools', 'technologies', 'verified', 'languages', 'buildTool'];

/**
 * Adds the front matter keys of the old file that the new content does not have: a key that a person or the orchestrator added,
 * or one that the prompt does not name (such as `modules`). A key that the agent wrote keeps its new value.
 */
export function keepOtherKeys(content: string, previousText: string | undefined): string {
  const old = previousText === undefined ? undefined : parseDocument(previousText);
  const doc = parseDocument(content);
  if (old === undefined || doc === undefined) return content;
  const missing = Object.entries(old.data).filter(([key]) => !(key in doc.data) && !AGENT_KEYS.includes(key));
  return missing.length === 0 ? content : renderDocument({ ...doc.data, ...Object.fromEntries(missing) }, doc.body);
}

/**
 * Saves the new content of a core file (AC-505, AC-507.3): sets the owned front matter, runs the checks,
 * moves the old file to `history/` and writes the new one atomically. When a check fails nothing is written.
 */
export async function saveCoreFile(ctx: KnowledgeContext, store: KnowledgeStore, kind: CoreKind, content: string, previous: KnowledgeFile | undefined): Promise<SaveResult> {
  const now = isoSeconds(ctx.clock.now());
  const meta: KnowledgeMeta = {
    type: 'repo-knowledge',
    kind,
    repository: ctx.repo.name,
    created: previous?.meta?.created ?? now,
    updated: now,
    validated: now,
    sourceCommit: ctx.commit,
    inputsHash: inputsHashFor(ctx, kind),
  };
  const text = withMeta(keepOtherKeys(content, previous?.text), meta);
  const name = `${kind}.md`;
  const findings = await checkBeforeSave(text, kind, ctx.options.config.knowledge.maxFileKb, ctx.scan);
  if (findings.length > 0) return { ok: false, message: `${name} was not saved: ${describeFindings(findings)}` };
  if (previous !== undefined) await store.archive(name, now);
  await store.write(name, text);
  return { ok: true, updated: now };
}
