/** What the text of a story names about related repositories (AC-808.8). */
export interface StoryDeclarations {
  /** Local folders, as written. */
  folders: string[];
  /** Repositories: a web URL, `host:owner/name` or a key of `repositories.catalog`. */
  repositories: string[];
}

/** A URL ends before a space, a bracket, a quote or the `|` of a Jira link. Punctuation at the end is not part of it. */
const URL_PATTERN = /https?:\/\/[^\s<>()[\]{}"'`|]+/g;
// The lookbehind starts a match only at the begin of a run, so a long run of these characters costs no square time.
const TRAILING = /(?<![.,;:!?*])[.,;:!?*]+$/;
/** Quotes and brackets around a value of the label. */
const WRAPPING = /^[`"'<]+|(?<![`"'>])[`"'>]+$/g;
/** `Related repositories: ...`, also as a heading or in bold text. */
const LABEL = /^[ \t]*(?:#{1,6}[ \t]+related repositories[ \t]*:?|[*_]{0,2}related repositories[*_]{0,2}[ \t]*:[*_]{0,2})(.*)$/i;
const LIST_ITEM = /^[ \t]*[-*+][ \t]+(.*)$/;
/** `/x`, `~/x`, `.\x`, `..`, `C:\x` and `\\server\share`. */
const FOLDER = /^(?:[/\\~]|\.{1,2}(?:[/\\]|$)|[A-Za-z]:[/\\])/;

function urlsOf(text: string): string[] {
  return (text.match(URL_PATTERN) ?? []).map((url) => url.replace(TRAILING, ''));
}

/** The values of the items of the list under a label without a value. Empty lines before the list are skipped. */
function listUnder(lines: readonly string[], start: number): string[] {
  const values: string[] = [];
  for (const line of lines.slice(start)) {
    const item = LIST_ITEM.exec(line)?.[1];
    if (item !== undefined) values.push(item);
    else if (values.length > 0 || line.trim() !== '') break;
  }
  return values;
}

/** The values of every `Related repositories:` line, or of the list under it. */
function labelledValues(text: string): string[] {
  const lines = text.split(/\r?\n/);
  return lines.flatMap((line, index) => {
    const rest = LABEL.exec(line)?.[1];
    if (rest === undefined) return [];
    const values = rest.trim() === '' ? listUnder(lines, index + 1) : rest.split(',');
    return values.map((value) => value.trim().replace(WRAPPING, '')).filter((value) => value !== '');
  });
}

/**
 * The related repositories that the description of a story names: every URL that a code host reads as a repository, and the
 * folders and repositories of the `Related repositories:` lines. `isRepositoryUrl` is `parseRepositoryUrl` of the code hosts,
 * so a link to an issue, a pull request or a file names nothing.
 */
export function storyDeclarations(text: string, isRepositoryUrl: (url: string) => boolean): StoryDeclarations {
  const folders = new Set<string>();
  const repositories = new Set(urlsOf(text).filter(isRepositoryUrl));
  for (const value of labelledValues(text)) {
    const [url] = urlsOf(value);
    if (url !== undefined) repositories.add(url);
    else if (FOLDER.test(value)) folders.add(value);
    else repositories.add(value);
  }
  return { folders: [...folders], repositories: [...repositories] };
}
