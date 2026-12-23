/**
 * The variables that the code can give to a prompt (agent-runs section 3.3).
 * `result` and `validationErrors` are used by the prompt `repair-result` only.
 */
export const KNOWN_VARIABLES: readonly string[] = [
  'issueKey',
  'issueText',
  'comments',
  'repoKnowledge',
  'maxFileKb',
  'glossary',
  'spec',
  'specPart',
  'plan',
  'tasks',
  'findings',
  'gateResults',
  'failedCommand',
  'logExcerpt',
  'diff',
  'conflictedFiles',
  'newCommits',
  'reviewTarget',
  'pullRequest',
  'incident',
  'currentFile',
  'gitLog',
  'technology',
  'versionLine',
  'leadHint',
  'extraContext',
  'result',
  'validationErrors',
];

/** Variables that may be empty. The unit runner fills them with an empty text when the caller gives none. */
export const OPTIONAL_VARIABLES: readonly string[] = ['leadHint', 'extraContext'];

const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g;

/** The names of the `{{name}}` placeholders of a text, in order of first use, without repeats. */
export function usedVariables(template: string): string[] {
  const names = new Set<string>();
  for (const match of template.matchAll(PLACEHOLDER)) if (match[1] !== undefined) names.add(match[1]);
  return [...names];
}

/**
 * Replaces each `{{name}}` with the value of the variable (one pass, so a value that has `{{x}}` is not changed again).
 * A name with no value stays as it is and is returned in `missing`.
 */
export function replaceVariables(template: string, vars: Readonly<Record<string, string>>): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const text = template.replace(PLACEHOLDER, (whole, name: string) => {
    const value = Object.hasOwn(vars, name) ? vars[name] : undefined;
    if (value === undefined) {
      missing.add(name);
      return whole;
    }
    return value;
  });
  return { text, missing: [...missing] };
}
