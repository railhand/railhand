import type { FailureDetails, PartRecord, PartSummary, StoryRecord, StoryState, StorySummary } from '@railhand/core-api';
import { maskValue } from '../log/mask.ts';
import type { Masker } from '../log/mask.ts';

/** The stories whose next step belongs to a person (FR-1703: "Needs my attention"). */
const PERSON_STATES: readonly StoryState[] = ['NEEDS_REFINEMENT', 'SPEC_REVIEW', 'HUMAN_REVIEW', 'REVIEWED', 'BLOCKED'];

const ACTS_NEXT: Record<StoryState, string> = {
  ANALYZING: 'AI: reads the requirements',
  NEEDS_REFINEMENT: 'A person: answer the questions',
  SPEC_DRAFTING: 'AI: writes the spec',
  SPEC_REVIEW: 'A person: review the spec',
  PLANNING: 'AI: plans the parts',
  IMPLEMENTING: 'AI: writes the code and the pull requests',
  HUMAN_REVIEW: 'A person: review the pull requests',
  REVIEWING: 'AI: reviews the pull request',
  REVIEWED: 'A person: read the review',
  BLOCKED: 'A person: fix the cause and resume',
  CANCELLED: 'Nobody, the story is cancelled',
  DONE: 'Nobody, the story is done',
};

/** What the control API adds to a record to make its summary. */
export interface StoryFacts {
  title?: string;
  url?: string;
  specUrl?: string;
  openFailures: number;
  /** The last failure record of the story with the status `blocked`. */
  blocked?: FailureDetails;
  queue?: { position: number; reason: string };
  /** Used when the record has no history. */
  now: string;
}

function activeParts(record: StoryRecord): PartRecord[] {
  return record.parts.filter((part) => part.removed !== true);
}

/** True when a person must act: the story waits for a person or one part is blocked or waits for a review. */
export function needsAttention(record: StoryRecord): boolean {
  if (PERSON_STATES.includes(record.state)) return true;
  if (record.state === 'CANCELLED' || record.state === 'DONE') return false;
  return activeParts(record).some((part) => part.state === 'BLOCKED' || part.state === 'HUMAN_REVIEW');
}

/** True when the story is `BLOCKED` or one active part is `BLOCKED`. */
export function isBlockedNow(record: StoryRecord): boolean {
  return record.state === 'BLOCKED' || activeParts(record).some((part) => part.state === 'BLOCKED');
}

/** The reason of a block: the last block decision of the Team Lead, else the reason of the blocked record, else the last history entry. */
export function blockReasonOf(record: StoryRecord, blocked: FailureDetails | undefined): string | undefined {
  const decision = [...record.decisions].reverse().find((entry) => entry.action === 'block');
  if (decision !== undefined) return decision.reason;
  const reason = blocked?.history.findLast((event) => event.reason !== undefined)?.reason;
  return reason ?? (record.state === 'BLOCKED' || activeParts(record).some((part) => part.state === 'BLOCKED') ? record.history.at(-1)?.reason : undefined);
}

function partSummary(part: PartRecord, reason: string | undefined): PartSummary {
  return {
    number: part.number,
    title: part.title,
    state: part.state,
    ...(part.subTaskKey === undefined ? {} : { subTaskKey: part.subTaskKey }),
    ...(part.pr === undefined ? {} : { pullRequestUrl: part.pr.url }),
    ...(part.state === 'BLOCKED' && reason !== undefined ? { blockReason: reason } : {}),
  };
}

function pullRequestUrls(record: StoryRecord): string[] {
  const urls = [...(record.pullRequestUrl === undefined ? [] : [record.pullRequestUrl]), ...activeParts(record).flatMap((part) => (part.pr === undefined ? [] : [part.pr.url]))];
  return [...new Set(urls)];
}

/** The row of the list of stories. All text is masked. */
export function summaryOf(record: StoryRecord, facts: StoryFacts, masker: Masker): StorySummary {
  const reason = blockReasonOf(record, facts.blocked);
  const blockedNow = record.state === 'BLOCKED' && reason !== undefined;
  const summary: StorySummary = {
    key: record.key,
    title: facts.title ?? record.key,
    ...(facts.url === undefined ? {} : { url: facts.url }),
    kind: record.kind,
    state: record.state,
    owner: record.owner,
    attention: needsAttention(record),
    actsNext: ACTS_NEXT[record.state],
    updated: record.history.at(-1)?.time ?? facts.now,
    ...(facts.specUrl === undefined ? {} : { specUrl: facts.specUrl }),
    pullRequestUrls: pullRequestUrls(record),
    ...(facts.queue === undefined ? {} : { queue: facts.queue }),
    ...(blockedNow ? { blockReason: reason } : {}),
    ...(blockedNow && facts.blocked?.report !== undefined ? { report: facts.blocked.report } : {}),
    openFailures: facts.openFailures,
    parts: activeParts(record).map((part) => partSummary(part, reason)),
  };
  return maskValue(summary, masker);
}
