import type { Question, RoundAnswer } from '@railhand/core-api';

/** The question that asks for the target repository when Gate 0 finds none (AC-303.4, AC-814.4). */
export const REPOSITORY_QUESTION_ID = 'Q-REPOSITORY';

/** The question itself. */
export const REPOSITORY_QUESTION: Question = {
  id: REPOSITORY_QUESTION_ID,
  title: 'No target repository was found. Which repository should be changed?',
  context: 'The story names no repository that a configured code host can read, and the analysis could not find one. Write a repository URL, host:owner/name, a key of repositories.catalog or owner/name when one catalog entry has it.',
  options: [],
  recommended: '',
};

const QUESTION_LABEL = /^(?:Q\s*\d+|answer)\s*[:.)-]\s*/i;
const OPTION_LABEL = /^(?:option\s+)?[A-Za-z]\s*[:.,)-]\s*/i;
const OTHER_LABEL = /^other\b\s*[:.,)-]?\s*/i;
const LABELS = [QUESTION_LABEL, OPTION_LABEL, OTHER_LABEL];

/** Removes one answer wrapper from the start of the text. */
function withoutWrapper(text: string): string | undefined {
  for (const pattern of LABELS) {
    if (!pattern.test(text)) continue;
    const rest = text.replace(pattern, '').trim();
    return rest === '' ? undefined : rest;
  }
  return undefined;
}

/** The answer text without its optional wrappers, from the full text to the value alone. */
function candidates(text: string): string[] {
  const list: string[] = [];
  let current = text.trim();
  while (current !== '' && list.length < 4) {
    list.push(current);
    const next = withoutWrapper(current);
    if (next === undefined) break;
    current = next;
  }
  return list;
}

/**
 * Converts the text of a `Q-REPOSITORY` answer with the workflow converter (AC-814.4).
 * The optional `Q<n>:` label, an option letter and the word `other` with its separator belong to the answer form,
 * not to the value. The exact answer text stays in `decisions.md`.
 */
export function repositoryValueOfAnswer(answer: string, resolve: (value: string) => string | undefined): string | undefined {
  for (const candidate of candidates(answer)) {
    const repository = resolve(candidate);
    if (repository !== undefined) return repository;
  }
  return undefined;
}

/** The canonical repository from the answer to `Q-REPOSITORY` of a round, if that answer has one. */
export function repositoryFromAnswers(answers: readonly RoundAnswer[] | undefined, resolve: (value: string) => string | undefined): string | undefined {
  const answer = answers?.find((entry) => entry.questionId === REPOSITORY_QUESTION_ID);
  return answer === undefined ? undefined : repositoryValueOfAnswer(answer.text, resolve);
}
