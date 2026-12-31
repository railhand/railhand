import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { QuestionRound } from '@railhand/core-api';
import { z } from 'zod';
import { atomicWrite } from '../platform/files.ts';
import { approvalRound, readApprovals } from './approval.ts';
import { overridesContext } from './context-files.ts';
import type { KnowledgeFile, KnowledgeStore } from './files.ts';
import { parseDocument, renderDocument } from './frontmatter.ts';
import { approvalHash, checkProfileCommands, parseCommand, readProfile } from './profile.ts';
import type { Profile } from './profile.ts';
import { excerptOf, runProfileCommand } from './profile-run.ts';
import { prepareProfile, saveCoreFile, withChangeLog } from './save.ts';
import type { KnowledgeContext } from './types.ts';

/** The most fix rounds of `fix-profile` (AC-504.3). */
export const MAX_FIX_ROUNDS = 2;

/** What the profile gate decided. `ok` means the profile is approved and checked. */
export type ProfileGateOutcome = { status: 'ok' } | { status: 'needs-approval'; round: QuestionRound } | { status: 'blocked'; reason: string };

/** How much of the end of a log goes into a blocked reason. A person reads it, so it is shorter than the excerpt for the agent. */
const REASON_LOG_LINES = 20;
const REASON_LOG_CHARS = 2000;

/** What the gate gives when a stop, the kill switch or `cancel` aborted the step. The caller discards it. */
const STOPPED: ProfileGateOutcome = { status: 'blocked', reason: 'The profile check was stopped' };

function stopped(ctx: KnowledgeContext): boolean {
  return ctx.signal?.aborted === true;
}

const StateSchema = z.object({ schemaVersion: z.literal(1), fixRounds: z.number().int().min(0) });

async function readFixRounds(dir: string): Promise<number> {
  try {
    const parsed = StateSchema.safeParse(JSON.parse(await readFile(join(dir, 'profile-check.json'), 'utf8')));
    return parsed.success ? parsed.data.fixRounds : 0;
  } catch {
    return 0;
  }
}

async function writeFixRounds(dir: string, fixRounds: number): Promise<void> {
  await atomicWrite(join(dir, 'profile-check.json'), `${JSON.stringify({ schemaVersion: 1, fixRounds })}\n`);
}

function blockedForProfile(ctx: KnowledgeContext, store: KnowledgeStore, why: string): ProfileGateOutcome {
  const next = ctx.nextStep ?? `resume the story in the web page or run: railhand resume ${ctx.story.key}`;
  return {
    status: 'blocked',
    reason:
      `The profile check for ${ctx.repo.name} is blocked: ${why}\n` +
      `Fix the cause above, then ${next}\n` +
      `The file ${store.path('overrides.md')} is optional. Railhand never creates or edits it. ` +
      'Create or update it yourself only when agents need extra facts or rules, for example "Use JDK 21 for builds" or "Do not change files under docs/spec". ' +
      'Write plain Markdown. This file cannot repair a failed command by itself.',
  };
}

/** A timeout or a stop is not a fault of the profile, so there is no fix round (AC-504.4, AC-504.6). */
function blockedForTimeout(ctx: KnowledgeContext, store: KnowledgeStore, key: 'install' | 'fullCheck', argv: readonly string[]): ProfileGateOutcome {
  const more = `When it needs more time, set timeouts.${key} (minutes) in ${store.path('profile.md')}`;
  return blockedForProfile(ctx, store, `The command ${argv.join(' ')} timed out or was stopped, so it is not a fault of the profile. ${more}`);
}

/** Why the fix rounds did not help. `excerpt` is already masked (`excerptOf`), so its end is safe to show. */
function roundsUsedUp(failedCommand: string, excerpt: string): string {
  const tail = excerpt.split('\n').slice(-REASON_LOG_LINES).join('\n').slice(-REASON_LOG_CHARS);
  return `The profile check still fails after ${String(MAX_FIX_ROUNDS)} fix rounds. Last failed command: ${failedCommand}\nThe end of its log:\n${tail}`;
}

/** Runs the check of each tool of the profile (AC-504.1). Returns the name of the first tool that fails. */
async function failedTool(ctx: KnowledgeContext, profile: Profile): Promise<string | undefined> {
  for (const tool of profile.tools) {
    const parsed = parseCommand(tool.command);
    if (!parsed.ok) return tool.name;
    try {
      const result = await runProfileCommand(ctx, profile, 'tools', parsed.argv);
      if (result.exitCode !== 0) return tool.name;
      if (tool.expect !== undefined && !matchesExpect(tool.expect, result.output)) return tool.name;
    } catch {
      return tool.name;
    }
  }
  return undefined;
}

/** A pattern with a group that has a quantifier inside and is repeated again, such as `(a+)+`. It can take very long to match (ReDoS). */
const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]/;
const MAX_PATTERN_LENGTH = 200;

/**
 * True when the output has the `expect` text of a tool. The text is a regular expression. The AI writes it, so a long pattern or one that
 * repeats a repeated group is compared as plain text, and a pattern that is not valid is plain text too.
 */
export function matchesExpect(pattern: string, output: string): boolean {
  if (pattern.length > MAX_PATTERN_LENGTH || NESTED_QUANTIFIER.test(pattern)) return output.includes(pattern);
  try {
    return new RegExp(pattern).test(output);
  } catch {
    return output.includes(pattern);
  }
}

async function markVerified(store: KnowledgeStore, file: KnowledgeFile): Promise<void> {
  const doc = parseDocument(file.text);
  if (doc !== undefined) await store.write(file.name, renderDocument({ ...doc.data, verified: true }, doc.body));
}

/**
 * The profile commands run in the source clone and can change files. The agent runs of this step and of the stories need a clean
 * clone (AC-501.3, AC-606.6). No stop signal, so a stopped step leaves no changes either.
 */
function resetSource(ctx: KnowledgeContext): Promise<void> {
  return ctx.git.reset(ctx.repo, ctx.sourceDir);
}

/** One `fix-profile` round. Returns a blocked result, or `undefined` when a new profile was saved and the loop must start again. */
async function fixRound(ctx: KnowledgeContext, store: KnowledgeStore, file: KnowledgeFile, failedCommand: string, excerpt: string): Promise<ProfileGateOutcome | undefined> {
  const used = await readFixRounds(store.dir);
  if (used >= MAX_FIX_ROUNDS) {
    await writeFixRounds(store.dir, 0);
    return blockedForProfile(ctx, store, roundsUsedUp(failedCommand, excerpt));
  }
  await writeFixRounds(store.dir, used + 1);
  await resetSource(ctx);
  const run = await ctx.units.fixProfile({
    storyKey: ctx.story.key,
    repository: ctx.repo.name,
    round: used + 1,
    sourceDir: ctx.sourceDir,
    variables: { currentFile: file.text, failedCommand, logExcerpt: excerpt },
    contextFiles: await overridesContext(store),
    ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
  });
  if (stopped(ctx)) return STOPPED;
  // A transient outage of the agent uses no round. The Team Lead retries the whole knowledge step (AC-511.2).
  if (!run.ok && run.error?.kind === 'transient') {
    await writeFixRounds(store.dir, used);
    throw run.error;
  }
  if (!run.ok) {
    await writeFixRounds(store.dir, 0);
    return blockedForProfile(ctx, store, `fix-profile failed: ${run.message}`);
  }
  if (!run.result.changed) {
    await writeFixRounds(store.dir, 0);
    const detail = run.result.changeLogLine?.trim();
    return blockedForProfile(ctx, store, `fix-profile did not change the profile${detail === undefined || detail === '' ? '' : `: ${detail}`}`);
  }
  if (run.result.content === undefined) {
    await writeFixRounds(store.dir, 0);
    return blockedForProfile(ctx, store, 'fix-profile said it changed the profile but returned no content');
  }
  const content = prepareProfile(withChangeLog(run.result.content, ctx, run.result.changeLogLine), []);
  const saved = await saveCoreFile(ctx, store, 'profile', content, file);
  if (!saved.ok) {
    await writeFixRounds(store.dir, 0);
    return blockedForProfile(ctx, store, saved.message);
  }
  return undefined;
}

async function pending(ctx: KnowledgeContext, store: KnowledgeStore, profile: Profile, hash: string): Promise<ProfileGateOutcome | undefined> {
  const approvals = await readApprovals(store.dir);
  if (approvals.approved?.hash === hash) return undefined;
  return { status: 'needs-approval', round: await approvalRound(ctx, store.dir, profile, hash) };
}

/**
 * The profile gate (FR-504, FR-512). In a loop: check the command grammar, ask for approval when the hash of
 * `commands`, `env` and `tools` is new, check the tools, and run `fullCheck` once (`verified: true`).
 * A failure starts `fix-profile`, at most 2 rounds. Each fix gives a new profile, and a new profile needs a new approval,
 * so the gate can return `needs-approval` in the middle of the rounds. The count is kept in `profile-check.json`.
 */
export async function gateProfile(ctx: KnowledgeContext, store: KnowledgeStore): Promise<ProfileGateOutcome> {
  try {
    return await checkUntilDone(ctx, store);
  } finally {
    await resetSource(ctx);
  }
}

/** The loop of the profile gate. It ends when the profile is checked, needs an approval or is blocked. */
async function checkUntilDone(ctx: KnowledgeContext, store: KnowledgeStore): Promise<ProfileGateOutcome> {
  for (;;) {
    if (stopped(ctx)) return STOPPED;
    const file = await store.read('profile.md');
    if (file === undefined) return blockedForProfile(ctx, store, 'profile.md is missing');
    const read = readProfile(file.text);
    if (!read.ok) return blockedForProfile(ctx, store, read.reason);
    const { profile } = read;
    const problems = checkProfileCommands(profile);
    if (problems.length > 0) {
      const blocked = await fixRound(ctx, store, file, 'profile commands', problems.map((problem) => problem.reason).join('\n'));
      if (blocked !== undefined) return blocked;
      continue;
    }
    const waiting = await pending(ctx, store, profile, approvalHash(profile));
    if (waiting !== undefined) return waiting;
    const tool = await failedTool(ctx, profile);
    if (stopped(ctx)) return STOPPED;
    if (tool !== undefined) return blockedForProfile(ctx, store, `The tool ${tool} is missing or has the wrong version. Install it, or change tools in profile.md`);
    const outcome = await verify(ctx, store, file, profile);
    if (outcome !== 'retry') return outcome;
  }
}

/** Runs `commands.install` once for an unverified profile. A failure gives the profile to `fix-profile`, like a failed `fullCheck`. */
async function installDependencies(ctx: KnowledgeContext, store: KnowledgeStore, file: KnowledgeFile, profile: Profile): Promise<ProfileGateOutcome | 'retry' | 'continue'> {
  const line = profile.commands.install;
  const parsed = line === undefined ? undefined : parseCommand(line);
  if (!parsed?.ok) return 'continue';
  const result = await runProfileCommand(ctx, profile, 'install', parsed.argv);
  if (stopped(ctx)) return STOPPED;
  if (result.timedOut || result.exitCode === -1) return blockedForTimeout(ctx, store, 'install', parsed.argv);
  if (result.exitCode === 0) return 'continue';
  const blocked = await fixRound(ctx, store, file, parsed.argv.join(' '), excerptOf(ctx, result.output));
  return blocked ?? 'retry';
}

async function verify(ctx: KnowledgeContext, store: KnowledgeStore, file: KnowledgeFile, profile: Profile): Promise<ProfileGateOutcome | 'retry'> {
  if (profile.verified === true) {
    await writeFixRounds(store.dir, 0);
    return { status: 'ok' };
  }
  const full = profile.commands.fullCheck;
  const parsed = full === undefined ? undefined : parseCommand(full);
  if (!parsed?.ok) {
    ctx.options.logger.warn('The profile has no fullCheck command, so it stays unverified', { repository: ctx.repo.name });
    ctx.warnings.push('The profile has no fullCheck command and is not verified');
    return { status: 'ok' };
  }
  const installed = await installDependencies(ctx, store, file, profile);
  if (installed !== 'continue') return installed;
  const result = await runProfileCommand(ctx, profile, 'fullCheck', parsed.argv);
  if (stopped(ctx)) return STOPPED;
  if (result.exitCode === 0) {
    await markVerified(store, file);
    await writeFixRounds(store.dir, 0);
    return { status: 'ok' };
  }
  if (result.timedOut || result.exitCode === -1) return blockedForTimeout(ctx, store, 'fullCheck', parsed.argv);
  const blocked = await fixRound(ctx, store, file, parsed.argv.join(' '), excerptOf(ctx, result.output));
  return blocked ?? 'retry';
}
