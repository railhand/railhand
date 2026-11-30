import type { Question } from '@railhand/core-api';

/** The letters that the trackers write in front of the options of a question. The last option is "other". */
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

const OTHER_TEXT = 'other, please describe';

function letterOf(index: number): string {
  return LETTERS[index] ?? String(index + 1);
}

/** The options of a question as text lines, the same letters as in the tracker: `A: USD`, `C (recommended): EUR`, `D: other, please describe`. */
export function optionLines(question: Question): string[] {
  const lines = question.options.map((option, index) => `${letterOf(index)}${option === question.recommended ? ' (recommended)' : ''}: ${option}`);
  return [...lines, `${letterOf(question.options.length)}: ${OTHER_TEXT}`];
}

/** A letter at the start of an answer, with an optional note after `:`, `.`, `,`, `)` or `-`. A word that only starts with a letter is not a choice. */
const CHOICE = /^\s*(?:option\s+)?([A-Za-z])(?:\s*[:.,)-]\s*([\s\S]*))?\s*$/i;

/**
 * The option that a person chose with a letter (AC-304.2). `B` gives the text of option B, `B: because of the contract` adds the note,
 * and the letter of "other" gives the text of the person. Free words, or a letter that no option has, give `undefined`.
 */
export function chosenOption(question: Question, answer: string): string | undefined {
  const match = CHOICE.exec(answer);
  if (match?.[1] === undefined) return undefined;
  const index = LETTERS.indexOf(match[1].toUpperCase());
  const note = (match[2] ?? '').trim();
  if (index === question.options.length) return `other: ${note === '' ? 'the person gave no text' : note}`;
  const option = question.options[index];
  if (index < 0 || option === undefined) return undefined;
  return note === '' ? option : `${option} (note of the person: ${note})`;
}
