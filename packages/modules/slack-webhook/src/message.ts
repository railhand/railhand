import type { Notification } from '@railhand/core-api';

/** The longest text that the module sends. Slack accepts more, but a longer text is not useful. */
export const MAX_TEXT_LENGTH = 3000;

/** Replaces control characters, such as line breaks, with a space, so each part is one line. */
function singleLine(text: string): string {
  let result = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    result += code < 0x20 || (code >= 0x7f && code <= 0x9f) ? ' ' : char;
  }
  return result;
}

/**
 * Escapes the three characters that Slack treats as markup (`&`, `<`, `>`).
 * Then `<!channel>`, `<@U123>` and links in a title never become a mention.
 */
function escapeSlack(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

const ELLIPSIS = '...';

/** The most characters (after escaping) that each line part may have. The sum is below `MAX_TEXT_LENGTH`. */
const KEY_LIMIT = 100;
const TITLE_LIMIT = 600;
const ACTION_LIMIT = 1000;
const WHERE_LIMIT = 1000;

/**
 * One cleaned part with at most `limit` characters after escaping.
 * A longer part is cut before the escaping is counted as a whole, one character at a time, so the cut never
 * stays inside an entity such as `&amp;` and never splits a surrogate pair. The cut part ends with `...`.
 */
function part(text: string, limit: number): string {
  const line = singleLine(text);
  const whole = escapeSlack(line);
  if (whole.length <= limit) return whole;
  let result = '';
  for (const char of line) {
    const piece = escapeSlack(char);
    if (result.length + piece.length > limit - ELLIPSIS.length) break;
    result += piece;
  }
  return result + ELLIPSIS;
}

/** The key that starts the message: the story key, else the project key, else the kind. */
export function messageKey(n: Notification): string {
  return n.storyKey ?? n.projectKey ?? n.kind;
}

/**
 * Writes the home folder as `~`. A local path of a notification is below it and holds the account name of the
 * computer, which must not go to Slack (AC-1603.2). A URL stays as it is, because there the same text follows a host name.
 */
function withoutHome(text: string, home: string): string {
  const folder = home.replace(/[\\/]+$/, '');
  // The home folder `/` would turn every slash into `~`.
  if (folder === '') return text;
  const names = folder.split(/[\\/]/).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // Without case, because Windows and macOS write one folder in any case. `jdoe-old` and `jdoe.bak` are other folders.
  return text.replace(new RegExp(`(?<![\\w.-])${names.join('[\\\\/]')}(?![\\w-]|\\.\\w)`, 'gi'), '~');
}

/**
 * The text of AC-1603.1: `<key>: <title>`, `<action>` and `<where>` on three lines, with `home` written as `~`.
 * It has no recipient and no report (AC-1603.2). Each part has its own limit, so a long title
 * is cut and the `where` line stays. The whole text is never longer than `MAX_TEXT_LENGTH`.
 */
export function slackText(n: Notification, home: string): string {
  const line = (text: string, limit: number): string => part(withoutHome(text, home), limit);
  const first = `${part(messageKey(n), KEY_LIMIT)}: ${line(n.title, TITLE_LIMIT)}`;
  return `${first}\n${line(n.action, ACTION_LIMIT)}\n${line(n.where, WHERE_LIMIT)}`;
}

/** The project key of a notification: the field, else the part of the story key before the last dash. */
export function projectKeyOf(n: Notification): string | undefined {
  if (n.projectKey !== undefined) return n.projectKey;
  const dash = n.storyKey?.lastIndexOf('-') ?? -1;
  return dash > 0 ? n.storyKey?.slice(0, dash) : undefined;
}
