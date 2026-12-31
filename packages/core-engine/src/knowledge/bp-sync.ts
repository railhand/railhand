import { createHash } from 'node:crypto';
import type { LibraryFileRef } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import { checkBeforeSave, describeFindings } from './checks.ts';
import { chooseLine, mergeBestPractices, parseIndex, ruleBlocks } from './best-practices.ts';
import type { KnowledgeFile, KnowledgeStore } from './files.ts';
import { parseDuration } from './freshness.ts';
import { isoSeconds } from './kinds.ts';
import { readProfile } from './profile.ts';
import type { Profile } from './profile.ts';
import type { KnowledgeContext, KnowledgeMeta } from './types.ts';

type Technology = Profile['technologies'][number];

/** The name of a technology becomes a file name. The profile is written by an AI, so only a plain name is used. */
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function refKey(ref: LibraryFileRef): string {
  return `${ref.technology}/${ref.file}@${ref.updated ?? ''}`;
}

function warnOld(ctx: KnowledgeContext, refs: readonly LibraryFileRef[]): void {
  const limit = parseDuration(ctx.options.config.bestPractices.maxAge);
  for (const ref of refs) {
    const updated = Date.parse(ref.updated ?? '');
    if (Number.isNaN(updated) || ctx.clock.now().getTime() - updated <= limit) continue;
    const text = `The best-practices file ${ref.technology}/${ref.file} is older than ${ctx.options.config.bestPractices.maxAge}`;
    ctx.options.logger.warn(text, { repository: ctx.repo.name });
    ctx.warnings.push(text);
  }
}

/** The command that makes the missing library file of a version line. */
function updateCommand(tech: Technology, line: string): string {
  return `railhand best-practices update ${tech.name} --version ${line}`;
}

async function notifyMissing(ctx: KnowledgeContext, tech: Technology, line: string): Promise<void> {
  const command = updateCommand(tech, line);
  await ctx.options.notifier?.notify({
    kind: 'best-practices-missing',
    storyKey: ctx.story.key,
    title: `Best practices for ${tech.name} ${line} are missing`,
    action: command,
    where: `${tech.name}/${line}.md`,
    recipients: [ctx.story.owner],
  });
}

interface Selection {
  index: NonNullable<ReturnType<typeof parseIndex>>;
  line: string;
  exact: boolean;
  /** The version for the front matter: the cleaned version, or the newest line when the version is unknown. */
  version: string;
  /** True when the profile has a non-empty version without a number, so a warning is logged (AC-509.7). */
  unparsed: boolean;
  commonRef: LibraryFileRef | undefined;
  lineRef: LibraryFileRef | undefined;
}

function warnUnknown(ctx: KnowledgeContext, tech: Technology, chosen: Selection): void {
  const used = chosen.lineRef !== undefined ? `the newest line ${chosen.line} was used` : 'only the common rules were used';
  const message = `The version of the technology ${tech.name} is unknown in profile.md, so ${used}`;
  ctx.options.logger.warn(message, { repository: ctx.repo.name });
  ctx.warnings.push(message);
}

async function select(ctx: KnowledgeContext, refs: readonly LibraryFileRef[], tech: Technology): Promise<Selection | undefined> {
  const own = refs.filter((ref) => ref.technology === tech.name);
  const indexRef = own.find((ref) => ref.file === 'index.md');
  const index = indexRef === undefined ? undefined : parseIndex((await ctx.provider.read(indexRef)) ?? '');
  if (index === undefined) return undefined;
  const choice = chooseLine(index, tech.version, own.map((ref) => ref.file));
  const lineFile = choice.used === undefined ? undefined : `${choice.used}.md`;
  return {
    index,
    line: choice.line,
    exact: !choice.missing,
    version: choice.version ?? (choice.line === '' ? 'unknown' : choice.line),
    unparsed: choice.version === undefined && tech.version.trim() !== '',
    commonRef: own.find((ref) => ref.file === 'common.md'),
    lineRef: own.find((ref) => ref.file === lineFile),
  };
}

function metaFor(ctx: KnowledgeContext, tech: Technology, libraryFiles: string[], created: string | undefined, now: string): KnowledgeMeta {
  return {
    type: 'repo-knowledge',
    kind: 'best-practices',
    repository: ctx.repo.name,
    created: created ?? now,
    updated: now,
    validated: now,
    sourceCommit: ctx.commit,
    inputsHash: createHash('sha256').update(libraryFiles.join('\n')).digest('hex'),
    technology: tech.name,
    technologyVersion: tech.version,
    provider: ctx.provider.id,
    libraryFiles,
  };
}

async function readRef(ctx: KnowledgeContext, ref: LibraryFileRef | undefined): Promise<string | undefined> {
  return ref === undefined ? undefined : ctx.provider.read(ref);
}

/**
 * True when the new merge has the library files and the rules of the file that is there. The rules are compared too, because
 * an override of a team changes them without a new date in the list of the library (AC-509.4).
 */
function isUpToDate(existing: KnowledgeFile, libraryFiles: readonly string[], text: string): boolean {
  return JSON.stringify(existing.meta?.libraryFiles ?? []) === JSON.stringify(libraryFiles) && ruleBlocks(existing.text) === ruleBlocks(text);
}

/** Merges the library files of one technology. A technology without library files is skipped. */
async function mergeOne(ctx: KnowledgeContext, store: KnowledgeStore, refs: readonly LibraryFileRef[], tech: Technology): Promise<void> {
  if (!PLAIN_NAME.test(tech.name)) {
    const message = `The technology name "${tech.name}" in profile.md is not a plain name, so no best-practices file was made for it`;
    ctx.options.logger.warn(message, { repository: ctx.repo.name });
    ctx.warnings.push(message);
    return;
  }
  const chosen = await select(ctx, refs, tech);
  if (chosen === undefined) return;
  const used = [chosen.commonRef, chosen.lineRef].filter((ref): ref is LibraryFileRef => ref !== undefined);
  warnOld(ctx, used);
  if (chosen.unparsed) warnUnknown(ctx, tech, chosen);
  // Each step warns, so the report of each pull request has the line (AC-412.1). The notification comes once, with the write below.
  if (!chosen.exact) ctx.warnings.push(`The best-practices file for ${tech.name} ${chosen.line} is missing. Run: ${updateCommand(tech, chosen.line)}`);
  const libraryFiles = used.map(refKey);
  const name = `best-practices/${tech.name}.md`;
  const existing = await store.read(name);
  const now = isoSeconds(ctx.clock.now());
  const meta = metaFor(ctx, { name: tech.name, version: chosen.version }, libraryFiles, existing?.meta?.created, now);
  const text = mergeBestPractices(chosen.index, await readRef(ctx, chosen.commonRef), await readRef(ctx, chosen.lineRef), meta);
  if (existing !== undefined && isUpToDate(existing, libraryFiles, text)) return;
  const findings = await checkBeforeSave(text, 'best-practices', ctx.options.config.knowledge.maxFileKb, ctx.scan);
  if (findings.length > 0) {
    const message = `${name} was not saved: ${describeFindings(findings)}`;
    ctx.options.logger.warn(message, { repository: ctx.repo.name });
    ctx.warnings.push(message);
    return;
  }
  if (existing !== undefined) await store.copyToHistory(name, now);
  await store.write(name, text);
  if (!chosen.exact) await notifyMissing(ctx, tech, chosen.line);
}

/**
 * Merges best practices (FR-509): for each of the first `maxTechnologies` technologies of the profile, one file
 * `best-practices/<technology>.md` from `common.md` and the version line file. A file of a technology that left the
 * profile moves to `history/` (AC-509.5). A failure keeps the old file (FR-511).
 */
export async function syncBestPractices(ctx: KnowledgeContext, store: KnowledgeStore): Promise<void> {
  const file = await store.read('profile.md');
  const read = file === undefined ? undefined : readProfile(file.text);
  if (!read?.ok) return;
  const technologies = read.profile.technologies.slice(0, ctx.options.config.bestPractices.maxTechnologies);
  try {
    const refs = await ctx.provider.list();
    for (const tech of technologies) await mergeOne(ctx, store, refs, tech);
  } catch (error) {
    const message = `Best practices could not be merged: ${errorMessage(error)}`;
    ctx.options.logger.warn(message, { repository: ctx.repo.name });
    ctx.warnings.push(message);
    return;
  }
  const keep = new Set(technologies.map((tech) => tech.name));
  for (const name of await store.listBestPractices()) {
    if (!keep.has(name)) await store.archive(`best-practices/${name}.md`, isoSeconds(ctx.clock.now()));
  }
}
