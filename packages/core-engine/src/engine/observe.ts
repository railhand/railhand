import { join, relative, sep } from 'node:path';
import type { DocsStore, Question, Signal, StoryRecord } from '@railhand/core-api';
import { highestRounds, pendingOutcomes, readOutcomes } from '../actions/outcomes.ts';
import { readSpec } from '../actions/spec-files.ts';
import type { Outcome, Observation } from '../workflow/types.ts';
import { openRound } from '../workflow/ids.ts';
import { observeParts } from './observe-parts.ts';
import type { PartObserveDeps } from './observe-parts.ts';
import { jsonObject, readJsonFile, readOrBroken, readTextOr } from '../actions/json-file.ts';
import type { BrokenFileError } from '../actions/json-file.ts';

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
 * The broken state files of the observation, if there are some. A name is relative to the story folder, because the reason of the
 * block goes to the tracker and the notifiers, and they must not get a path of this computer.
 */
function brokenFilesOf(storyDir: string, broken: readonly BrokenFileError[]): Pick<Observation, 'brokenFiles'> {
  if (broken.length === 0) return {};
  return { brokenFiles: broken.map(({ file, message }) => ({ name: relative(storyDir, file).split(sep).join('/'), error: message })) };
}

/**
 * Reads everything that `decide` needs for one story (workflow section 4.1): the pending outcomes, the highest rounds,
 * the signals, the issue facts, the answers of the open round, the spec review (only in `SPEC_REVIEW`), `decisions.md`,
 * the last spec and the facts of the parts. The code host is read only for a part with a pull request.
 * A broken outcome file, `spec.json`, `delivery.json` or `tasks.json` must not stop the read, because then no signal is read and
 * `cancel` does not work. The observation names the file, and `decide` blocks the story (D-20, D-159).
 */
export async function observeStory(record: StoryRecord, ports: ObservePorts, now: Date): Promise<Observed> {
  const { tracker } = ports;
  const storyDir = ports.paths.storyDir(record.key);
  const broken: BrokenFileError[] = [];
  const all = await readOrBroken(readOutcomes(storyDir), [], broken);
  const issue = await tracker.readIssue(record.key);
  const round = openRound(record);
  const answers = round === undefined ? undefined : await tracker.readAnswers(record.key, round.number);
  const roundQuestions = round === undefined ? undefined : await questionsOf(storyDir, round.kind, round.number);
  const spec = await readOrBroken(readSpec(storyDir), undefined, broken);
  const signals = [...(await tracker.readSignals(record.key, record.expected)), ...(ports.requestSignals?.(record.key) ?? [])];
  const generatedPaths = await readGeneratedPaths(record, ports);
  const parts = record.parts.length === 0 ? undefined : await observeParts(ports, record, broken);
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
    ...(spec === undefined ? {} : { spec }),
    ...(generatedPaths === undefined ? {} : { generatedPaths }),
    ...(parts === undefined ? {} : { parts }),
    // Last, because each read above can add a broken file.
    ...brokenFilesOf(storyDir, broken),
  };
  return { observation, outcomes: all, observedAt: now.toISOString() };
}

/** `observe(record, ports, now)` of FR-811.3. `now` is the time of the read. */
export async function observe(record: StoryRecord, ports: ObservePorts, now: Date): Promise<Observation> {
  return (await observeStory(record, ports, now)).observation;
}
