/** A part of a library file. A rule block has an `id`, any other text (front matter, headings) has none. */
export interface RulePart {
  id: string | undefined;
  lines: string[];
}

const RULE_HEADING = /^### (\S+)/;
const ANY_HEADING = /^#{1,3} /;
const FENCE = /^\s*(```|~~~)/;

/**
 * Splits a file into parts. A rule block starts at `### <RULE-ID>` and ends before the next heading
 * of level 1 to 3. Headings inside code fences are text.
 * Joining the `lines` of all parts with a line break gives the original text.
 */
export function splitRules(text: string): RulePart[] {
  const parts: RulePart[] = [];
  let current: RulePart = { id: undefined, lines: [] };
  let inFence = false;
  for (const line of text.split('\n')) {
    if (FENCE.test(line)) inFence = !inFence;
    const heading = inFence ? null : ANY_HEADING.exec(line);
    if (heading !== null) {
      parts.push(current);
      current = { id: RULE_HEADING.exec(line)?.[1], lines: [] };
    }
    current.lines.push(line);
  }
  parts.push(current);
  return parts.filter((part) => part.lines.length > 0);
}

/** The text without a byte order mark. Some Windows tools write one at the start of a UTF-8 file. */
export function withoutBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function trailingBlankCount(lines: string[]): number {
  let count = 0;
  while (count < lines.length && lines[lines.length - 1 - count]?.trim() === '') count += 1;
  return count;
}

/** The new lines of a block, with the number of blank lines at its end taken from the old block. */
function withOldEnding(replacement: string[], old: string[]): string[] {
  const body = replacement.slice(0, replacement.length - trailingBlankCount(replacement));
  return [...body, ...old.slice(old.length - trailingBlankCount(old))];
}

/**
 * Replaces each rule block of the library text by the block of the override text that has the same rule ID.
 * A rule that exists only in the override is not added. A rule that exists only in the library stays.
 */
export function applyOverride(library: string, override: string): string {
  const replacements = new Map<string, string[]>();
  // With the mark in front, a heading in the first line would not be seen.
  for (const part of splitRules(withoutBom(override))) {
    if (part.id !== undefined) replacements.set(part.id, part.lines);
  }
  if (replacements.size === 0) return library;
  const parts = splitRules(library).map((part) => {
    const replacement = part.id === undefined ? undefined : replacements.get(part.id);
    return replacement === undefined ? part.lines : withOldEnding(replacement, part.lines);
  });
  return parts.flat().join('\n');
}
