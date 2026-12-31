/**
 * Glob matching without a regular expression, so a pattern from an agent cannot make the matcher slow.
 * The time is the pattern length times the path length, whatever the stars are.
 */

/** More brace options than this, or a longer pattern, is not a real glob. The caller says what such a pattern matches. */
const MAX_OPTIONS = 64;
const MAX_PATTERN_LENGTH = 512;

type Token =
  | { readonly kind: 'char'; readonly char: string }
  | { readonly kind: 'one' }
  | { readonly kind: 'star' }
  | { readonly kind: 'deep' }
  | { readonly kind: 'folders' };

/** The options of the first `{a,b}` group, recursively. `undefined` when there are too many options. */
function expandBraces(pattern: string): string[] | undefined {
  const open = pattern.indexOf('{');
  const close = open < 0 ? -1 : pattern.indexOf('}', open);
  if (open < 0 || close < 0) return [pattern];
  const head = pattern.slice(0, open);
  const tail = pattern.slice(close + 1);
  const result: string[] = [];
  for (const option of pattern.slice(open + 1, close).split(',')) {
    const inner = expandBraces(head + option + tail);
    if (inner === undefined) return undefined;
    result.push(...inner);
    if (result.length > MAX_OPTIONS) return undefined;
  }
  return result;
}

function tokenize(pattern: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < pattern.length) {
    const char = pattern.charAt(index);
    if (char === '*' && pattern.charAt(index + 1) === '*') {
      const folders = pattern.charAt(index + 2) === '/';
      tokens.push({ kind: folders ? 'folders' : 'deep' });
      index += folders ? 3 : 2;
    } else {
      tokens.push(char === '*' ? { kind: 'star' } : char === '?' ? { kind: 'one' } : { kind: 'char', char });
      index += 1;
    }
  }
  return tokens;
}

/** What a token and everything after it give at one position. `step` is true when a path character is left. */
interface Cell {
  readonly here: string | undefined;
  /** The rest of the pattern matches from the next position. */
  readonly next: boolean;
  /** The rest of the pattern matches from this position (the token matches nothing). */
  readonly same: boolean;
  /** This token and the rest match from the next position. */
  readonly again: boolean;
  /** The text from here has a slash that is followed by a match of the rest. */
  readonly slash: boolean;
}

function cellMatches(token: Token, cell: Cell): boolean {
  const step = cell.here !== undefined;
  const inFolder = step && cell.here !== '/';
  switch (token.kind) {
    case 'char':
      return cell.here === token.char && cell.next;
    case 'one':
      return inFolder && cell.next;
    case 'star':
      return cell.same || (inFolder && cell.again);
    case 'deep':
      return cell.same || (step && cell.again);
    case 'folders':
      return cell.same || cell.slash;
  }
}

/** One row of the table: does the token and everything after it match the path from each position? */
function rowOf(token: Token, path: string, after: readonly boolean[]): boolean[] {
  const size = path.length;
  const row = new Array<boolean>(size + 1).fill(false);
  // `folders` is `**` plus `/`: zero folders, or any text that ends with a slash.
  let slash = false;
  for (let at = size; at >= 0; at -= 1) {
    const here = at < size ? path.charAt(at) : undefined;
    const next = after[at + 1] === true;
    slash = here !== undefined && ((here === '/' && next) || slash);
    row[at] = cellMatches(token, { here, next, same: after[at] === true, again: row[at + 1] === true, slash });
  }
  return row;
}

function matchTokens(tokens: readonly Token[], path: string): boolean {
  let after = new Array<boolean>(path.length + 1).fill(false);
  after[path.length] = true;
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index];
    if (token !== undefined) after = rowOf(token, path, after);
  }
  return after[0] === true;
}

/** A test of a path against one prepared pattern. */
export type GlobMatcher = (path: string) => boolean;

/** A pattern with one `*` and no other wildcard, such as `detekt*.yml`: the start and the end are compared. `*` stays in one folder. */
function oneStar(option: string): GlobMatcher | undefined {
  const [start = '', end, ...more] = option.split('*');
  if (end === undefined || more.length > 0 || option.includes('?')) return undefined;
  return (path) => path.length >= start.length + end.length && path.startsWith(start) && path.endsWith(end) && !path.slice(start.length, path.length - end.length).includes('/');
}

/** Prepares one pattern without braces. Most patterns are a name or have one star, and need no table. */
function compileOption(option: string): GlobMatcher {
  const wildcard = option.search(/[*?]/);
  if (wildcard < 0) return (path) => path === option;
  const simple = oneStar(option);
  if (simple !== undefined) return simple;
  const tokens = tokenize(option);
  const start = option.slice(0, wildcard);
  return (path) => path.startsWith(start) && matchTokens(tokens, path);
}

/**
 * Prepares a glob for many paths with `/` separators. Supported: `*` (no `/`), `**`, `**` plus `/` (zero or more folders),
 * `?` and `{a,b}`. A pattern that ends with `/` matches every file below that folder.
 * A pattern with more than 64 brace options or more than 512 characters is not a real glob, so it gives `tooComplex`.
 * The default is a match, because most callers read a match as the careful answer: two parts may touch the same file, a protected
 * path changed, a check applies. A list where a match allows something (`touches`, or the generated files of the coverage) gives
 * `false`.
 */
export function compileGlob(pattern: string, tooComplex = true): GlobMatcher {
  const normal = pattern.startsWith('./') ? pattern.slice(2) : pattern;
  const full = normal.endsWith('/') ? `${normal}**` : normal;
  const options = full.length > MAX_PATTERN_LENGTH ? undefined : expandBraces(full);
  if (options === undefined) return () => tooComplex;
  const matchers = options.map(compileOption);
  return (path) => matchers.some((matches) => matches(path));
}

/** Matches one path against a glob, as `compileGlob` reads it. */
export function globMatch(pattern: string, path: string, tooComplex = true): boolean {
  return compileGlob(pattern, tooComplex)(path);
}

/** True when at least one glob matches the path. */
export function matchesAny(patterns: readonly string[], path: string): boolean {
  return patterns.some((pattern) => globMatch(pattern, path));
}
