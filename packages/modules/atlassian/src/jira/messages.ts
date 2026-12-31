import type { QuestionRound, RoundAnswer, RoundAnswers, TrackerMessage, TrackerUser } from '@railhand/core-api';
import { adfToMarkdown } from './adf-read.ts';
import { commentDoc, QUESTION_IDS_PREFIX } from './comment-doc.ts';
import { readComments } from './read.ts';
import type { JiraSession } from './session.ts';
import { toUtcIso } from './types.ts';

const MARKER_START = 'railhand:';
/** A marker line as the module writes it: `railhand:<id>` alone on a line, or the `<!-- railhand:<id> -->` form. */
const MARKER_LINE = /^(?:railhand:\S+|<!--\s*railhand:\S+\s*-->)$/;

/** True when the first or the last line of a comment is a real marker line. A person who only quotes the text is not a match. */
export function hasMarkerLine(text: string): boolean {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  return [lines[0], lines[lines.length - 1]].some((line) => line !== undefined && MARKER_LINE.test(line));
}

/** True when `text` holds the marker as a whole word, so `round-2` does not match `round-20`. */
export function containsMarker(text: string, marker: string): boolean {
  return new RegExp(`${marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(text);
}

interface CommentInput {
  markdown: string;
  marker: string;
  mentions?: TrackerUser[] | undefined;
  questionIds?: string[];
}

/** Posts a comment unless a comment with the marker exists (AC-1805.1). Returns the ID of the comment. */
async function postComment(session: JiraSession, key: string, input: CommentInput): Promise<{ id: string }> {
  const existing = (await readComments(session, key)).find((comment) => containsMarker(adfToMarkdown(comment.body), input.marker));
  if (existing !== undefined) return { id: existing.id };
  const body = commentDoc({ markdown: input.markdown, marker: input.marker, ...(input.mentions === undefined ? {} : { mentions: input.mentions }), ...(input.questionIds === undefined ? {} : { questionIds: input.questionIds }) });
  const created = await session.client.jira<{ id: string }>('POST', `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { body: { body }, retries: 0 });
  return { id: created.id };
}

/** `IssueTracker.postMessage`: idempotent by the marker, with `mention` nodes for the recipients. */
export function postMessage(session: JiraSession, key: string, message: TrackerMessage): Promise<{ id: string }> {
  return postComment(session, key, { markdown: message.body, marker: message.marker, mentions: message.mentions });
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The Markdown of a question round. Each question has the number `Q<n>` that the answer starts with. */
export function renderRound(round: QuestionRound): string {
  const lines = [`## Questions, round ${String(round.round)}`, '', 'How to answer: write one comment. Start each answer on a new line with the question number, then write the letter of the option that you choose, for example "Q1: B". If you choose the option "other", write its letter and your own text, for example "Q2: D, my own answer". A short note after a colon is fine, for example "Q1: B: my reason". Then set the status to the answered status.', ''];
  round.questions.forEach((question, index) => {
    lines.push(`### Q${String(index + 1)}. ${question.title}`, '', question.context, '');
    question.options.forEach((option, number) => {
      lines.push(`- ${LETTERS[number] ?? String(number + 1)}${option === question.recommended ? ' (recommended)' : ''}: ${option}`);
    });
    lines.push(`- ${LETTERS[question.options.length] ?? String(question.options.length + 1)}: other, please describe`, '');
  });
  return lines.join('\n');
}

/** `IssueTracker.postQuestions`: one comment for the round, found again by its marker. */
export async function postQuestions(session: JiraSession, key: string, round: QuestionRound): Promise<void> {
  await postComment(session, key, { markdown: renderRound(round), marker: round.marker, mentions: round.mentions, questionIds: round.questions.map((question) => question.id) });
}

/** Reads the answers of the comments that follow the question comment: lines that start with `Q<n>:`. */
export function parseAnswerText(text: string, ids: string[]): RoundAnswer[] {
  const answers = new Map<number, string[]>();
  let current: string[] | undefined;
  for (const line of text.split('\n')) {
    const start = /^\s*Q(\d+)\s*[:.)-]\s?(.*)$/.exec(line);
    const number = start?.[1] === undefined ? 0 : Number(start[1]);
    if (start !== null && number >= 1 && number <= ids.length) {
      current = [start[2] ?? ''];
      answers.set(number, current);
    } else if (current !== undefined) {
      current.push(line);
    }
  }
  return [...answers.entries()].sort((a, b) => a[0] - b[0]).map(([number, lines]) => ({ questionId: ids[number - 1] ?? `Q${String(number)}`, text: lines.join('\n').trim() }));
}

function idsOf(text: string): string[] {
  const line = text.split('\n').find((entry) => entry.startsWith(QUESTION_IDS_PREFIX));
  return line === undefined ? [] : line.slice(QUESTION_IDS_PREFIX.length).split(',').map((id) => id.trim()).filter((id) => id !== '');
}

/**
 * `IssueTracker.readAnswers`: the answers in the comments after the question comment of the round.
 * Comments of the orchestrator (a marker line at the start or at the end) are skipped. A later answer to the same question wins.
 */
export async function readAnswers(session: JiraSession, key: string, round: number): Promise<RoundAnswers | undefined> {
  const comments = await readComments(session, key);
  const roundMarker = new RegExp(`${MARKER_START}\\S*:(?:round|approval)-${String(round)}(?![\\w-])`);
  const index = comments.findIndex((comment) => roundMarker.test(adfToMarkdown(comment.body)));
  const asked = comments[index];
  if (asked === undefined) return undefined;
  const ids = idsOf(adfToMarkdown(asked.body));
  const merged = new Map<string, RoundAnswer>();
  let answeredAt: string | undefined;
  for (const comment of comments.slice(index + 1)) {
    const text = adfToMarkdown(comment.body);
    if (hasMarkerLine(text)) continue;
    for (const answer of parseAnswerText(text, ids)) {
      merged.set(answer.questionId, answer);
      answeredAt = toUtcIso(comment.created);
    }
  }
  if (merged.size === 0) return undefined;
  return { round, answers: [...merged.values()], ...(answeredAt === undefined ? {} : { answeredAt }) };
}
