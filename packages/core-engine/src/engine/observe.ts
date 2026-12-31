import { join } from 'node:path';
import { isOrchError } from '@railhand/core-api';
import type { DocsStore, Question, Signal, StoryRecord } from '@railhand/core-api';
import { highestRounds, pendingOutcomes, readOutcomes } from '../actions/outcomes.ts';
import { readSpec } from '../actions/spec-files.ts';
import type { Outcome, Observation } from '../workflow/types.ts';
import { openRound } from '../workflow/ids.ts';
import { observeParts } from './observe-parts.ts';
import type { PartObserveDeps } from './observe-parts.ts';
import { jsonObject, readJsonFile, readTextOr } from '../actions/json-file.ts';

/** The ports that `observe` reads (FR-811.3). It is the only code that reads ports for a tick. */
export interface ObservePorts extends PartObserveDeps {
  docs: DocsStore;
  /** Signals from request files (`resume`, `cancel`) for a story key. */
  requestSignals?(key: string): Signal[];
  /** Generated paths from `profile.md` for a repository (AC-308.5). */
  generatedPaths?(repository: string): Promise<string[]>;
}

/** What `observe` also gives to the tick: all outcomes of the story, used or not (the Team Lead needs them). */
export interface Observed {
  observation: Observation;
  outcomes: Outcome[];
  /** UTC time of the read. */
  observedAt: string;
}

async function questionsOf(storyDir: string, kind: string, n: number): Promise<Question[] | undefined> {
  return (await readJsonFile(join(storyDir, 'rounds', `${kind}-${String(n)}.json`), jsonObject<{ questions: Question[] }>()))?.questions;
}

async function readGeneratedPaths(record: StoryRecord, ports: ObservePorts): Promise<string[] | undefined> {
  if (record.parts.length === 0 || record.repository === undefined || ports.generatedPaths === undefined) return undefined;
  const paths = await ports.generatedPaths(record.repository);
  return paths.length === 0 ? undefined : paths;
}

/**
 * Reads `spec.json`. A broken one must not stop the read of the story, because then no signal is read and `cancel` does not work.
 * The observation carries the error, and `decide` blocks the story (D-20).
 */
async function specOf(storyDir: string): Promise<Pick<Observation, 'spec' | 'brokenSpec'>> {
  try {
    const spec = await readSpec(storyDir);
    return spec === undefined ? {} : { spec };
  } catch (error) {
    if (!isOrchError(error) || error.kind !== 'permanent') throw error;
    return { brokenSpec: error.message };
  }
}

/**
 * Reads everything that `decide` needs for one story (workflow section 4.1): the pending outcomes, the highest rounds,
 * the signals, the issue facts, the answers of the open round, the spec review (only in `SPEC_REVIEW`), `decisions.md`,
 * the last spec and the facts of the parts. The code host is read only for a part with a pull request.
 */
export async function observeStory(record: StoryRecord, ports: ObservePorts, now: Date): Promise<Observed> {
  const { tracker } = ports;
  const storyDir = ports.paths.storyDir(record.key);
  const all = await readOutcomes(storyDir);
  const issue = await tracker.readIssue(record.key);
  const round = openRound(record);
  const answers = round === undefined ? undefined : await tracker.readAnswers(record.key, round.number);
  const roundQuestions = round === undefined ? undefined : await questionsOf(storyDir, round.kind, round.number);
  const specFacts = await specOf(storyDir);
  const signals = [...(await tracker.readSignals(record.key, record.expected)), ...(ports.requestSignals?.(record.key) ?? [])];
  const generatedPaths = await readGeneratedPaths(record, ports);
  const observation: Observation = {
    outcomes: pendingOutcomes(all, record),
    rounds: highestRounds(all),
    signals,
    issue: {
      text: issue.text,
      isFinal: issue.isFinal,
      type: issue.type,
      ...(issue.reporter === undefined ? {} : { reporter: issue.reporter }),
      ...(issue.assignee === undefined ? {} : { assignee: issue.assignee }),
      ...(issue.url === undefined ? {} : { url: issue.url }),
      title: issue.title,
    },
    ...(answers === undefined ? {} : { answers }),
    ...(roundQuestions === undefined ? {} : { roundQuestions }),
    ...(record.state === 'SPEC_REVIEW' ? { review: await ports.docs.readReview(record.key) } : {}),
    decisionsText: await readTextOr(join(storyDir, 'decisions.md'), ''),
    ...specFacts,
    ...(generatedPaths === undefined ? {} : { generatedPaths }),
    ...(record.parts.length === 0 ? {} : { parts: await observeParts(ports, record) }),
  };
  return { observation, outcomes: all, observedAt: now.toISOString() };
}

/** `observe(record, ports, now)` of FR-811.3. `now` is the time of the read. */
export async function observe(record: StoryRecord, ports: ObservePorts, now: Date): Promise<Observation> {
  return (await observeStory(record, ports, now)).observation;
}
