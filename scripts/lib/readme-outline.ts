/** The `##` sections that every package README must have, in this order (AC-N09.2). */
export const README_SECTIONS = [
  'Why this package exists',
  'What it does',
  'Install',
  'Configure',
  'Make changes',
  'Check and build',
] as const;

/** Maps the text of each `## ` heading outside code fences to the line of its first use. */
function headingLines(text: string): Map<string, number> {
  const lines = new Map<string, number>();
  let fence: string | undefined;
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    const marker = /^(```|~~~)/.exec(line)?.[1];
    if (marker !== undefined) {
      if (fence === undefined) fence = marker;
      else if (fence === marker) fence = undefined;
    } else if (fence === undefined && line.startsWith('## ')) {
      const title = line.slice(3).trim();
      if (!lines.has(title)) lines.set(title, index);
    }
  }
  return lines;
}

/**
 * Checks the outline of a package README (AC-N09.2 and AC-N09.3).
 * The six sections of `README_SECTIONS` must be `##` headings in this order. Other sections may sit anywhere.
 * Returns one finding per problem and per section, for example `README.md misses the section "Install"`.
 * A missing section is not also reported as out of order.
 */
export function checkReadmeOutline(text: string): string[] {
  const lines = headingLines(text);
  const findings: string[] = [];
  README_SECTIONS.forEach((section, position) => {
    const line = lines.get(section);
    if (line === undefined) {
      findings.push(`README.md misses the section "${section}"`);
      return;
    }
    const earlier = README_SECTIONS.slice(0, position);
    if (earlier.some((other) => (lines.get(other) ?? -1) > line)) {
      findings.push(`README.md has the section "${section}" out of order`);
    }
  });
  return findings;
}
