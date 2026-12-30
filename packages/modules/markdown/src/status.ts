import type { StoryRecord } from '@railhand/core-api';

/** Who acts next, in plain words. */
export interface NextAction {
  /** The person (the owner) or `railhand` or `nobody`. */
  waitingFor: string;
  text: string;
}

const PERSON_STATES = new Set(['NEEDS_REFINEMENT', 'SPEC_REVIEW', 'HUMAN_REVIEW', 'REVIEWED', 'BLOCKED']);

/** True for a state in which a person must act. */
export function waitsForPerson(state: string): boolean {
  return PERSON_STATES.has(state);
}

/** Says who acts next (AC-1105.2). `round` is the number of the newest question round. */
export function nextAction(record: Pick<StoryRecord, 'state' | 'owner'>, round: number | undefined): NextAction {
  const owner = record.owner;
  switch (record.state) {
    case 'NEEDS_REFINEMENT': {
      const file = round === undefined ? 'questions/' : `questions/round-${String(round).padStart(2, '0')}.md`;
      return { waitingFor: owner, text: `${owner}: answer the questions in ${file}` };
    }
    case 'SPEC_REVIEW':
      return { waitingFor: owner, text: `${owner}: read spec/index.md and set the decision in spec-review.md` };
    case 'HUMAN_REVIEW':
      return { waitingFor: owner, text: `${owner}: review the pull request and merge it, or write comments` };
    case 'REVIEWED':
      return { waitingFor: owner, text: `${owner}: read the review on the pull request or in messages/` };
    case 'BLOCKED':
      return { waitingFor: owner, text: `${owner}: read why the story is blocked, fix it, then add request: resume to story.md` };
    case 'DONE':
    case 'CANCELLED':
      return { waitingFor: 'nobody', text: 'nobody: the story is finished' };
    case 'ANALYZING':
    case 'SPEC_DRAFTING':
    case 'PLANNING':
    case 'IMPLEMENTING':
    case 'REVIEWING':
      return { waitingFor: 'railhand', text: `railhand: works on the step ${record.state}` };
  }
}

function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
}

/** The text of `status.md`: front matter, the "who acts next" line and the table of state changes. */
export function renderStatus(record: Pick<StoryRecord, 'key' | 'state' | 'history'>, updated: string, next: NextAction): string {
  const rows = record.history.map((entry) => `| ${entry.time} | ${entry.from ?? '-'} | ${entry.to} | ${cell(entry.reason)} |`);
  return [
    '---',
    `state: ${record.state}`,
    `waitingFor: ${next.waitingFor}`,
    `updated: ${updated}`,
    '---',
    `# ${record.key}: status`,
    '',
    `Who acts next: ${next.text}`,
    '',
    '## State changes',
    '',
    '| Time | From | To | Reason |',
    '|---|---|---|---|',
    ...rows,
    '',
  ].join('\n');
}
