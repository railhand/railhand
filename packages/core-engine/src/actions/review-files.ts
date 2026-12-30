import { join } from 'node:path';
import type { CheckRun, PrFile, Severity } from '@railhand/core-api';
import { z } from 'zod';
import { atomicWrite } from '../platform/files.ts';
import type { GateReport } from '../engine/services.ts';
import { jsonObject, readJsonFile, readTextOr } from './json-file.ts';

/** One CI check of the head commit. `required` is true for a required check of the repository (AC-320.1). */
export interface ReviewCheckFact {
  name: string;
  status: CheckRun['status'];
  conclusion?: CheckRun['conclusion'];
  required: boolean;
}

/** What a review request read from the pull request. It is saved in `<story folder>/review/pr.json`. */
export interface ReviewFacts {
  url: string;
  /** `host:owner/name`. */
  repository: string;
  number: number;
  title: string;
  headSha: string;
  headBranch: string;
  baseBranch: string;
  /** The checkout with the head of the pull request. */
  checkout: string;
  files: PrFile[];
  checks: ReviewCheckFact[];
  issueKeys: string[];
}

/** The folder of the files of a review request. */
export function reviewDir(storyDir: string): string {
  return join(storyDir, 'review');
}

/** Saves the facts of the pull request. */
export async function writeFacts(storyDir: string, facts: ReviewFacts): Promise<void> {
  await atomicWrite(join(reviewDir(storyDir), 'pr.json'), JSON.stringify(facts, null, 2));
}

/** Reads the saved facts. Gives `undefined` before the pull request was read. */
export async function readFacts(storyDir: string): Promise<ReviewFacts | undefined> {
  return readJsonFile(join(reviewDir(storyDir), 'pr.json'), jsonObject<ReviewFacts>());
}

/** Saves the text for the agents: the pull request and the story (`specPart` of the reviews). */
export async function writeStoryText(storyDir: string, text: string): Promise<void> {
  await atomicWrite(join(reviewDir(storyDir), 'story.md'), text);
}

/** The text that the reviews get as `specPart`. */
export async function readStoryText(storyDir: string): Promise<string> {
  return await readTextOr(join(reviewDir(storyDir), 'story.md'), '');
}

/** One line for each check: the reports of the diff checks, then the CI checks. */
export function renderChecks(reports: readonly GateReport[], checks: readonly ReviewCheckFact[]): string {
  const lines = reports.map((report) => `- ${report.name ?? `Gate ${String(report.gate)}`}: ${report.status}${report.status === 'PASSED' || report.reason === '' ? '' : ` (${report.reason})`}`);
  for (const check of checks) {
    const state = check.status === 'completed' ? (check.conclusion ?? 'completed') : check.status;
    lines.push(`- CI check ${check.name}${check.required ? ' (required)' : ''}: ${state}`);
  }
  return lines.join('\n');
}

/** Saves the check results. The reviews get them as the context file `gate-results.md`. */
export async function writeCheckResults(storyDir: string, text: string): Promise<void> {
  await atomicWrite(join(reviewDir(storyDir), 'gate-results.md'), text);
}

/** The saved check results. */
export async function readCheckResults(storyDir: string): Promise<string> {
  return await readTextOr(join(reviewDir(storyDir), 'gate-results.md'), '');
}

/** The fingerprints of the findings that an earlier review of this story already posted. */
export async function readPosted(storyDir: string): Promise<Set<string>> {
  return new Set((await readJsonFile(join(reviewDir(storyDir), 'posted.json'), z.array(z.string()))) ?? []);
}

/** Adds fingerprints to the posted list. */
export async function addPosted(storyDir: string, fingerprints: readonly string[]): Promise<void> {
  const all = await readPosted(storyDir);
  for (const fingerprint of fingerprints) all.add(fingerprint);
  await atomicWrite(join(reviewDir(storyDir), 'posted.json'), JSON.stringify([...all].sort()));
}

/** What a review posts. It is saved before the post, so a repeat after a kill reports the same numbers (AC-320.7). */
export interface PendingReview {
  /** The idempotency key of the write. */
  key: string;
  counts: Record<Severity, number>;
  skippedPosted: number;
  fingerprints: string[];
}

/** Saves what the next review posts. */
export async function writePendingReview(storyDir: string, pending: PendingReview): Promise<void> {
  await atomicWrite(join(reviewDir(storyDir), 'pending.json'), JSON.stringify(pending));
}

/** The saved numbers of the review with this key. */
export async function readPendingReview(storyDir: string, key: string): Promise<PendingReview | undefined> {
  const pending = await readJsonFile(join(reviewDir(storyDir), 'pending.json'), jsonObject<PendingReview>());
  return pending?.key === key ? pending : undefined;
}
