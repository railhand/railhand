import { OrchError } from '@railhand/core-api';
import type { KnowledgeMeta } from './types.ts';

const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/** Turns a duration such as `30m`, `12h` or `7d` into milliseconds. */
export function parseDuration(text: string): number {
  const match = /^(\d+)([mhd])$/.exec(text);
  const unit = match?.[2] === undefined ? undefined : UNITS[match[2]];
  if (match?.[1] === undefined || unit === undefined) {
    throw new OrchError('permanent', `"${text}" is not a duration. Use <integer>m, <integer>h or <integer>d`, { system: 'knowledge' });
  }
  return Number(match[1]) * unit;
}

/**
 * A file is fresh while `validated` plus `ttl` is in the future and the hash of its input files did not change (FR-506).
 * It is computed at read time. An unreadable `validated` time counts as expired.
 */
export function isFresh(meta: Pick<KnowledgeMeta, 'validated' | 'inputsHash'>, ttl: string, currentInputsHash: string, now: Date): boolean {
  if (meta.inputsHash !== currentInputsHash) return false;
  const validated = Date.parse(meta.validated);
  if (Number.isNaN(validated)) return false;
  return validated + parseDuration(ttl) > now.getTime();
}
