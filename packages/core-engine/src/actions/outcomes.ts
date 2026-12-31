import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { errorCode } from '@railhand/core-api';
import type { StoryRecord } from '@railhand/core-api';
import { z } from 'zod';
import { atomicWrite } from '../platform/files.ts';
import { roundKey } from '../workflow/ids.ts';
import type { Outcome } from '../workflow/types.ts';
import type { GateReport, StepFailure } from '../engine/services.ts';
import type { ExecContext } from './context.ts';
import { readJsonFile } from './json-file.ts';

/** An outcome before the executor gives it a number and a time. */
export type NewOutcome = Outcome extends infer O ? (O extends Outcome ? Omit<O, 'seq' | 'finishedAt'> : never) : never;

/** The folder that holds the outcomes of a story: `<story folder>/outcomes/`. */
export function outcomesDir(storyDir: string): string {
  return join(storyDir, 'outcomes');
}

function fileName(seq: number, id: string): string {
  return `${String(seq).padStart(6, '0')}-${id.replaceAll(/[^A-Za-z0-9._-]/g, '-')}.json`;
}

const OutcomeHead = z.looseObject({ id: z.string(), seq: z.int(), promptId: z.string(), round: z.int(), step: z.string(), ok: z.boolean(), finishedAt: z.string() });

/** Checks the fields that every outcome has. The fields of each step are not checked. */
export const OutcomeFileSchema = z.custom<Outcome>((value) => OutcomeHead.safeParse(value).success);

/** Reads all outcomes of a story in order. A broken file is a `permanent` error with its name. When an ID comes twice, the newest one wins. */
export async function readOutcomes(storyDir: string): Promise<Outcome[]> {
  const dir = outcomesDir(storyDir);
  let names: string[];
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort();
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return [];
    throw error;
  }
  const byId = new Map<string, Outcome>();
  for (const name of names) {
    const outcome = await readJsonFile(join(dir, name), OutcomeFileSchema);
    if (outcome !== undefined) byId.set(outcome.id, outcome);
  }
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** True when the story has a good outcome with this ID. */
export async function hasGoodOutcome(storyDir: string, id: string): Promise<boolean> {
  return (await readOutcomes(storyDir)).some((outcome) => outcome.id === id && outcome.ok);
}

/** Writes an outcome. The number is one more than the highest number of the story. The caller keeps one writer per story. */
export async function saveOutcome(storyDir: string, outcome: NewOutcome, finishedAt: Date): Promise<Outcome> {
  const dir = outcomesDir(storyDir);
  await mkdir(dir, { recursive: true });
  const all = await readOutcomes(storyDir);
  const seq = (all.at(-1)?.seq ?? 0) + 1;
  const saved: Outcome = { ...outcome, seq, finishedAt: finishedAt.toISOString() };
  await atomicWrite(join(dir, fileName(seq, saved.id)), JSON.stringify(saved, null, 2));
  return saved;
}

/** The outcomes that the story has not used yet: their IDs are not in `handled.commentIds`. */
export function pendingOutcomes(all: readonly Outcome[], record: StoryRecord): Outcome[] {
  const handled = new Set(record.handled.commentIds);
  return all.filter((outcome) => !handled.has(outcome.id));
}

/** The highest round number of each prompt, used or not. It makes the next unit ID unique. A prompt of a part has its own key (`roundKey`). */
export function highestRounds(all: readonly Outcome[]): Record<string, number> {
  const rounds: Record<string, number> = {};
  for (const outcome of all) {
    const key = roundKey(outcome.promptId, outcome.partNumber);
    rounds[key] = Math.max(rounds[key] ?? 0, outcome.round);
  }
  return rounds;
}

/**
 * Saves the outcome of a gate run. A report with the status `ERROR` is a tool failure (AC-401.3): it goes to the Team Lead, and the
 * saved outcome is a failed one. The kind is `transient`, or the kind of the report. A `permanent` report wins, because a retry
 * cannot repair it. `state` is the state of the story or the part, for the failure record.
 */
export async function saveGateOutcome(ctx: ExecContext, done: Extract<NewOutcome, { step: 'gates' | 'review-gates' }>, reports: readonly GateReport[], failureOf: { storyKey: string; state: string }): Promise<void> {
  const storyDir = ctx.paths.storyDir(failureOf.storyKey);
  const now = ctx.clock.now();
  const errors = reports.filter((report) => report.status === 'ERROR');
  const error = errors.find((report) => report.errorKind === 'permanent') ?? errors[0];
  if (error === undefined) {
    await saveOutcome(storyDir, done, now);
    return;
  }
  const part = done.partNumber === undefined ? {} : { partNumber: done.partNumber };
  const failure: StepFailure = { storyKey: failureOf.storyKey, ...part, ...error.errorFacts, unitId: done.id, step: done.promptId, state: failureOf.state, kind: error.errorKind ?? 'transient', message: error.reason, logExcerpt: error.excerpt, time: now.toISOString() };
  ctx.services.failures.report(failure);
  await saveOutcome(storyDir, { id: done.id, promptId: done.promptId, round: done.round, ...part, step: 'gates', ok: false, failure }, now);
}
