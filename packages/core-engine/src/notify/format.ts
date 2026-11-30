import type { Notification } from '@railhand/core-api';

const BEL = '\u0007';
const ESC = '\u001b';

/** Terminals that show an OSC 9 desktop notification (D-15). */
const OSC9_TERMINALS = new Set(['iTerm.app', 'WezTerm', 'ghostty']);

/** Replaces every control character (line breaks, ESC, BEL and so on) with a space. */
export function singleLine(text: string): string {
  let result = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    result += code < 0x20 || (code >= 0x7f && code <= 0x9f) ? ' ' : char;
  }
  return result;
}

/** The short name of a notification: the story key, else the project key, else the kind. */
export function notificationKey(n: Notification): string {
  return singleLine(n.storyKey ?? n.projectKey ?? n.kind);
}

/** The three lines of the console block (AC-1601.1). Each line ends with a line feed. */
export function formatBlock(n: Notification): string {
  return [
    `[railhand] ACTION NEEDED  ${notificationKey(n)}  ${singleLine(n.title)}`,
    `  Open: ${singleLine(n.where)}`,
    `  Do:   ${singleLine(n.action)}`,
    '',
  ].join('\n');
}

function escapeData(text: string): string {
  return text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

function escapeProperty(text: string): string {
  return escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C');
}

/** The workflow command line of GitHub Actions (AC-1601.3), with the escapes of the command syntax. */
export function formatNotice(n: Notification): string {
  const key = escapeProperty(n.storyKey ?? n.projectKey ?? n.kind);
  return `::notice title=${key}::${escapeData(`${n.title} - ${n.action}`)}\n`;
}

/** The terminal signals of AC-1601.2: BEL, and OSC 9 only for the terminals of D-15. */
export function terminalSignals(title: string, termProgram: string | undefined): string {
  const osc = termProgram !== undefined && OSC9_TERMINALS.has(termProgram) ? `${ESC}]9;${singleLine(title)}${BEL}` : '';
  return `${BEL}${osc}`;
}
