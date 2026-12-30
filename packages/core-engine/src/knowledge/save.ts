import { appendChangeLog, keepLastChangeLogEntries, parseDocument, renderDocument, setSection, withMeta } from './frontmatter.ts';
import { checkBeforeSave, checkKnowledgeFile, describeFindings } from './checks.ts';
import type { KnowledgeFile, KnowledgeStore } from './files.ts';
import { inputsHashOf } from './inventory.ts';
import { isoSeconds, KIND_CATEGORIES } from './kinds.ts';
import { readProfile } from './profile.ts';
import type { CoreKind, KnowledgeContext, KnowledgeMeta } from './types.ts';
import { versionProblems } from './version.ts';

/** The result of a save. A failed check is not an exception (AC-505.3). */
export type SaveResult = { ok: true; updated: string } | { ok: false; message: string };

/** The `inputsHash` of a core file. */
export function inputsHashFor(ctx: Pick<KnowledgeContext, 'inventory'>, kind: CoreKind): string {
  return inputsHashOf(ctx.inventory, KIND_CATEGORIES[kind]);
}

/**
 * Sets `verified: false` in the front matter, and adds the section `## Differences` when the analysis found differences (AC-503.2).
 * A text without valid front matter stays as it is, so the check of a save still sees what the agent wrote and refuses it.
 */
export function prepareProfile(content: string, differences: readonly string[]): string {
  const doc = parseDocument(content);
  if (doc === undefined) return content;
  const body = differences.length === 0 ? doc.body : setSection(doc.body, 'Differences', differences.map((line) => `- ${line}`).join('\n'));
  return renderDocument({ ...doc.data, verified: false }, body);
}

/** The change log of a knowledge file keeps this many entries, so it cannot grow over the size limit. `history/` has the older files. */
const MAX_CHANGE_LOG_ENTRIES = 20;

/** Adds a change log line `<date>: <text>` to the content, when the text has a change log section, and removes the oldest entries. */
export function withChangeLog(content: string, ctx: Pick<KnowledgeContext, 'clock'>, line: string | undefined): string {
  const doc = parseDocument(content);
  if (doc === undefined || line === undefined || line.trim() === '') return content;
  const body = appendChangeLog(doc.body, `${isoSeconds(ctx.clock.now()).slice(0, 10)}: ${line.trim()}`);
  return renderDocument(doc.data, keepLastChangeLogEntries(body, MAX_CHANGE_LOG_ENTRIES));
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

/** The text that a save writes: the content of the agent with the front matter of the orchestrator. */
function coreText(ctx: KnowledgeContext, kind: CoreKind, content: string, previous: KnowledgeFile | undefined): { text: string; now: string } {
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
  return { text: withMeta(keepOtherKeys(content, previous?.text), meta), now };
}

/**
 * The `maxFileKb` that a prompt gets. It is 1 KB under the limit of the check, because a save checks the whole file:
 * the text of the agent plus the front matter and the change log line that the orchestrator adds (AC-503.5, AC-507.4).
 */
export function promptLimitKb(maxFileKb: number): string {
  return String(Math.max(1, maxFileKb - 1));
}

/**
 * Why the engine cannot read the profile that the agent wrote. Such a text must not replace a good `profile.md`: with it the gates
 * run no command, or the profile check blocks every story of the repository (AC-505.3).
 * It reads the content of the agent, before the orchestrator adds its own front matter.
 */
function readProblems(kind: CoreKind, content: string): string[] {
  if (kind !== 'profile') return [];
  const read = readProfile(content);
  return read.ok ? [] : [read.reason];
}

/**
 * The problems that would make a save refuse the content of the agent, without the secret scan (AC-505.2).
 * It is the same text and the same checks as `saveCoreFile`, so a save never fails for a reason that this list did not show.
 */
export function saveProblems(ctx: KnowledgeContext, kind: CoreKind, content: string, previous: KnowledgeFile | undefined): string[] {
  const { text } = coreText(ctx, kind, content, previous);
  return [...readProblems(kind, content), ...checkKnowledgeFile(text, kind, ctx.options.config.knowledge.maxFileKb).map((finding) => finding.message)];
}

/**
 * The `saveProblems` of an analysis (AC-503.3), and for a profile also a version that is not a version (AC-503.4).
 * A save does not refuse such a profile, the guard of AC-509.6 handles it.
 */
export function checkCoreContent(ctx: KnowledgeContext, kind: CoreKind, content: string, previous: KnowledgeFile | undefined): string[] {
  const problems = saveProblems(ctx, kind, content, previous);
  if (kind !== 'profile') return problems;
  const profile = readProfile(coreText(ctx, kind, content, previous).text);
  return profile.ok ? [...problems, ...versionProblems(profile.profile.technologies)] : problems;
}

/**
 * Saves the new content of a core file (AC-505, AC-507.3): sets the owned front matter, runs the checks,
 * copies the old file to `history/` and writes the new one atomically over it. When a check fails nothing is written.
 */
export async function saveCoreFile(ctx: KnowledgeContext, store: KnowledgeStore, kind: CoreKind, content: string, previous: KnowledgeFile | undefined): Promise<SaveResult> {
  const { text, now } = coreText(ctx, kind, content, previous);
  const name = `${kind}.md`;
  const unreadable = readProblems(kind, content);
  if (unreadable.length > 0) return { ok: false, message: `${name} was not saved: ${unreadable.join('. ')}` };
  const findings = await checkBeforeSave(text, kind, ctx.options.config.knowledge.maxFileKb, ctx.scan);
  if (findings.length > 0) return { ok: false, message: `${name} was not saved: ${describeFindings(findings)}` };
  if (previous !== undefined) await store.copyToHistory(name, now);
  await store.write(name, text);
  return { ok: true, updated: now };
}
