import type { PartRecord, StoryRecord } from '@railhand/core-api';

/**
 * The hidden marker of a write, `railhand:<key>:<kind>-<n>` (workflow section 4.2).
 * Without `n` the marker is `railhand:<key>:<kind>`.
 */
/** The start of every hidden marker that the orchestrator writes into a comment of the code host: `<!-- railhand:...-->`. A thread that ends with it waits for a person (AC-321.3). */
export const HIDDEN_MARKER_START = '<!-- railhand:';

export function marker(storyKey: string, kind: string, n?: number): string {
  return n === undefined ? `railhand:${storyKey}:${kind}` : `railhand:${storyKey}:${kind}-${String(n)}`;
}

/** The due entry of the reminder for a round (AC-304.4). */
export function reminderUnit(storyKey: string, round: number): string {
  return `${storyKey}:reminder:${String(round)}`;
}

/** The marker that says the answers of a round were used. */
export function answeredMarker(roundMarker: string): string {
  return `${roundMarker}:answered`;
}

/** The marker that says the analysis of a review request is done already (the model classified the story as a review request, so the result is saved). */
export function reviewAnalyzedMarker(storyKey: string): string {
  return marker(storyKey, 'review-analyzed');
}

/** The marker that says the knowledge step of the story is done. */
export function knowledgeReadyMarker(storyKey: string): string {
  return marker(storyKey, 'knowledge-ready');
}

/** True when the record has the ID in `handled.commentIds`. */
export function isHandled(record: StoryRecord, id: string): boolean {
  return record.handled.commentIds.includes(id);
}

/** One round of questions that the orchestrator posted. */
export interface PostedRound {
  number: number;
  /** `questions` rounds count in `limits.maxRefinementRounds`, `approval` rounds do not (AC-303.5). */
  kind: 'questions' | 'approval';
  marker: string;
  answered: boolean;
}

/** The rounds that the record knows, in order of number. They come from the markers in `handled.commentIds`. */
export function postedRounds(record: StoryRecord): PostedRound[] {
  const pattern = new RegExp(`^railhand:${escapeRegExp(record.key)}:(round|approval)-(\\d+)$`);
  const rounds: PostedRound[] = [];
  for (const id of record.handled.commentIds) {
    const match = pattern.exec(id);
    const kind = match?.[1];
    const number = Number(match?.[2]);
    if (match === null || (kind !== 'round' && kind !== 'approval')) continue;
    rounds.push({ number, kind: kind === 'round' ? 'questions' : 'approval', marker: id, answered: isHandled(record, answeredMarker(id)) });
  }
  return rounds.sort((a, b) => a.number - b.number);
}

/** The round that waits for an answer: the highest posted round that has no answered marker. */
export function openRound(record: StoryRecord): PostedRound | undefined {
  const open = postedRounds(record).filter((round) => !round.answered);
  return open.at(-1);
}

/** The number of the next round. Question rounds and approval rounds share one sequence. */
export function nextRoundNumber(record: StoryRecord): number {
  return (postedRounds(record).at(-1)?.number ?? 0) + 1;
}

/** The marker of a round. */
export function roundMarker(storyKey: string, kind: PostedRound['kind'], number: number): string {
  return marker(storyKey, kind === 'questions' ? 'round' : 'approval', number);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The next free number of `DEC-NNN` in the text of `decisions.md` (AC-304.2). */
export function nextDecisionNumber(decisionsText: string): number {
  let highest = 0;
  for (const match of decisionsText.matchAll(/\bDEC-(\d+)\b/g)) highest = Math.max(highest, Number(match[1]));
  return highest + 1;
}

/** `DEC-004`. */
export function decisionId(n: number): string {
  return `DEC-${String(n).padStart(3, '0')}`;
}

/** The key of the round counter of a prompt. A prompt of a part has its own counter for each part: `write-plan@2`. */
export function roundKey(promptId: string, partNumber?: number): string {
  return partNumber === undefined ? promptId : `${promptId}@${String(partNumber)}`;
}

/** The prompt ID that names a code gate stage in the outcome and in the unit ID. */
export function stagePrompt(stage: 'fix' | 'pre-pr' | 'review'): string {
  return stage === 'review' ? 'gate-6' : `gates-${stage}`;
}

/** The sub-task key of a part: the key that the tracker gave, or `<story key>-<NN>` while the sub-task is not known. */
export function subTaskKeyOf(storyKey: string, part: Pick<PartRecord, 'number' | 'subTaskKey'>): string {
  return part.subTaskKey ?? `${storyKey}-${String(part.number).padStart(2, '0')}`;
}

/** The unit ID of a part unit or gate run: `<key>-<NN>:<prompt>:<round>`. The same format as the unit IDs of the runner. */
export function partUnitId(storyKey: string, partNumber: number, promptId: string, round: number): string {
  return `${subTaskKeyOf(storyKey, { number: partNumber })}:${promptId}:${String(round)}`;
}

/** The marker of a write of a part, `railhand:<key>:<kind>-<NN>[-<n>]`. */
export function partMarker(storyKey: string, kind: string, partNumber: number, n?: number): string {
  return marker(storyKey, `${kind}-${String(partNumber).padStart(2, '0')}${n === undefined ? '' : `-${String(n)}`}`);
}

/** The marker that says the first plan of a part has passed (AC-310.1). */
export function planPassedMarker(storyKey: string, partNumber: number): string {
  return partMarker(storyKey, 'plan-passed', partNumber);
}

/** The marker that says Gate 6 passed for the work of one `implement-part` run of a part (AC-316.6). */
export function reviewPassedMarker(storyKey: string, partNumber: number, implementation: number): string {
  return partMarker(storyKey, 'review-passed', partNumber, implementation);
}
