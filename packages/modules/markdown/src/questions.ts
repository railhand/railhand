import type { QuestionRound, RoundAnswer } from '@railhand/core-api';
import { renderDocument } from './front-matter.ts';

/** The file name of a question round, for example `round-02.md`. */
export function roundFileName(round: number): string {
  return `round-${String(round).padStart(2, '0')}.md`;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * A text of the engine on one line. The parser of the answers reads headings and code fences line by line,
 * so such a line in a context would end the question before its answer.
 */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The text of a round file (spec section 3.2). Each question has an empty `Answer:` line (AC-1103.1). */
export function renderRound(key: string, round: QuestionRound, created: string): string {
  const head = renderDocument(
    { key, round: round.round, status: 'open', created, marker: round.marker, questions: round.questions.map((question) => question.id) },
    '',
  );
  const lines = [`# ${key}: questions, round ${String(round.round)}`, '', 'How to answer: after each "Answer:" write the letter of the option that you choose, for example "B". If you choose "other", write its letter and your own text, for example "D: my own answer". You can add a short note after a colon, for example "B: because of the contract". Then set status: answered.', ''];
  round.questions.forEach((question, index) => {
    lines.push(`## Q${String(index + 1)}. ${oneLine(question.title)}`, `Context: ${oneLine(question.context)}`);
    question.options.forEach((option, number) => {
      const mark = option === question.recommended ? ' (recommended)' : '';
      lines.push(`- ${LETTERS[number] ?? String(number + 1)}${mark}: ${oneLine(option)}`);
    });
    lines.push(`- ${LETTERS[question.options.length] ?? String(question.options.length + 1)}: other, please describe`, '', 'Answer:', '');
  });
  return head + lines.join('\n');
}

function isHeading(line: string): boolean {
  return /^#{1,6}\s/.test(line);
}

function trimBlankLines(lines: string[]): string {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]?.trim() === '') start += 1;
  while (end > start && lines[end - 1]?.trim() === '') end -= 1;
  return lines.slice(start, end).join('\n');
}

/**
 * Reads the answers of a round file body (AC-1103.2).
 * The text after each `Answer:` goes up to the next heading. A heading in a code fence does not count.
 * `ids` gives the question IDs by position. Without an ID the answer gets `Q<n>`.
 */
export function parseAnswers(body: string, ids: string[]): RoundAnswer[] {
  const answers: RoundAnswer[] = [];
  let current: { index: number; lines: string[]; started: boolean } | undefined;
  let fenced = false;
  const close = (): void => {
    if (current === undefined) return;
    answers.push({ questionId: ids[current.index - 1] ?? `Q${String(current.index)}`, text: trimBlankLines(current.lines) });
    current = undefined;
  };
  for (const line of body.split('\n')) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const question = fenced ? null : /^##\s+Q(\d+)\./.exec(line);
    if (question?.[1] !== undefined) {
      close();
      current = { index: Number(question[1]), lines: [], started: false };
    } else if (!fenced && isHeading(line)) {
      close();
    } else if (current !== undefined) {
      const answer = current.started ? null : /^Answer:\s?(.*)$/.exec(line);
      if (answer !== null && !current.started) {
        current.started = true;
        current.lines.push(answer[1] ?? '');
      } else if (current.started) {
        current.lines.push(line);
      }
    }
  }
  close();
  return answers;
}
