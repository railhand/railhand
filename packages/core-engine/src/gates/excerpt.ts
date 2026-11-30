import type { GateResult } from './types.ts';

const INTERESTING = /error|fail|exception/i;
const NEIGHBORS = 5;
const GAP = '...';

/** The order in which lines are picked: the lines with a problem and their neighbors first, then the last lines. */
function pickOrder(lines: readonly string[]): number[] {
  const order: number[] = [];
  const seen = new Set<number>();
  const add = (index: number): void => {
    if (index < 0 || index >= lines.length || seen.has(index)) return;
    seen.add(index);
    order.push(index);
  };
  lines.forEach((line, index) => {
    if (!INTERESTING.test(line)) return;
    for (let at = index - NEIGHBORS; at <= index + NEIGHBORS; at += 1) add(at);
  });
  for (let index = lines.length - 1; index >= 0; index -= 1) add(index);
  return order;
}

function gapCount(sorted: readonly number[]): number {
  let gaps = 0;
  for (let index = 1; index < sorted.length; index += 1) if ((sorted[index] ?? 0) - (sorted[index - 1] ?? 0) > 1) gaps += 1;
  return gaps;
}

/**
 * Cuts a log to at most `max` lines (AC-410.1). The lines with `error`, `fail` or `exception` and their 5 neighbor lines come first,
 * then the last lines. The kept lines stay in their order, and `...` marks a cut. The marks count in the limit.
 */
export function excerpt(log: string, max: number): string {
  if (log === '' || max < 1) return '';
  const lines = log.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length <= max) return lines.join('\n');
  const order = pickOrder(lines);
  let count = Math.min(max, order.length);
  let sorted = order.slice(0, count).sort((left, right) => left - right);
  while (count > 1 && sorted.length + gapCount(sorted) > max) {
    count -= 1;
    sorted = order.slice(0, count).sort((left, right) => left - right);
  }
  const out: string[] = [];
  let previous = -1;
  for (const index of sorted) {
    if (previous >= 0 && index - previous > 1) out.push(GAP);
    out.push(lines[index] ?? '');
    previous = index;
  }
  return out.join('\n');
}

/** The most lines of a log excerpt that goes to the fix agent (AC-410.1). */
export const MAX_LOG_LINES = 200;

/** The methods over the CRAP limit as a text block, highest first. Empty when there are none (AC-406.2). */
export function crapSection(result: Pick<GateResult, 'crap'>): string {
  if (result.crap === undefined || result.crap.length === 0) return '';
  const rows = result.crap.map((entry) => `- ${entry.path} ${entry.method} (line ${String(entry.firstLine)}): CRAP ${entry.crap.toFixed(1)}, complexity ${String(entry.complexity)}, coverage ${(entry.coverage * 100).toFixed(0)} %`);
  return `Methods over the CRAP limit, highest first:\n${rows.join('\n')}`;
}
