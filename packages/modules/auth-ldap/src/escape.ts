/**
 * Escapes a value for an LDAP search filter by the rules of RFC 4515 section 3.
 * The five special characters `*`, `(`, `)`, `\` and NUL become a backslash and two hex digits.
 * Every other character stays, so a user name cannot add filter parts.
 */
export function escapeFilterValue(value: string): string {
  let result = '';
  for (const char of value) {
    switch (char) {
      case '*':
        result += '\\2a';
        break;
      case '(':
        result += '\\28';
        break;
      case ')':
        result += '\\29';
        break;
      case '\\':
        result += '\\5c';
        break;
      case '\u0000':
        result += '\\00';
        break;
      default:
        result += char;
    }
  }
  return result;
}

/** The values that a filter template can use. */
export interface FilterValues {
  username?: string;
  dn?: string;
}

const PLACEHOLDER = /\{(username|dn)\}/g;

/**
 * Fills the `{username}` and `{dn}` placeholders of a filter template. Each value is escaped.
 * The template is read once from left to right, so a placeholder inside a value stays text.
 * A placeholder without a value is an error.
 */
export function fillFilter(template: string, values: FilterValues): string {
  return template.replace(PLACEHOLDER, (_all, name: 'username' | 'dn') => {
    const value = values[name];
    if (value === undefined) throw new Error(`The filter needs a value for {${name}}`);
    return escapeFilterValue(value);
  });
}

/** True when the filter has a `{username}` or `{dn}` placeholder. */
export function hasPlaceholder(template: string): boolean {
  return /\{(?:username|dn)\}/.test(template);
}

/** True when the text is one filter: balanced parentheses, and the first one closes at the very end. */
export function isSingleFilter(filter: string): boolean {
  let depth = 0;
  for (let index = 0; index < filter.length; index++) {
    if (filter[index] === '(') depth++;
    if (filter[index] === ')') depth--;
    if (depth < 0 || (depth === 0 && index < filter.length - 1)) return false;
  }
  return depth === 0 && filter.startsWith('(');
}

/** Joins complete filters with AND: `(&<first><second>)`. The parts must be filters that are already escaped. */
export function andFilters(...filters: string[]): string {
  return `(&${filters.join('')})`;
}
