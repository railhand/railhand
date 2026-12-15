import type { AgentUsage } from '@railhand/core-api';
import type { RunLogEvent } from './run-log.ts';

/** A token count is a whole number of zero or more. */
function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

type UsageSource = Partial<Record<keyof AgentUsage, unknown>>;

/** The four known keys of a usage with a count. `undefined` when `inputTokens` or `outputTokens` is missing or bad. */
function readUsage(source: UsageSource | undefined): AgentUsage | undefined {
  const inputTokens = count(source?.inputTokens);
  const outputTokens = count(source?.outputTokens);
  if (inputTokens === undefined || outputTokens === undefined) return undefined;
  const cacheReadTokens = count(source?.cacheReadTokens);
  const cacheWriteTokens = count(source?.cacheWriteTokens);
  return {
    inputTokens,
    outputTokens,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
  };
}

/**
 * The fields that the `agent-run-end` event gets from the usage of an outcome (AC-608.8). A module is a plugin, so only the four known keys
 * with a count are copied. An outcome without usage, or with a bad input or output number, gives no field. The keys are the same as the field names of `AgentUsage`.
 */
export function usageFields(usage: UsageSource | undefined): Partial<AgentUsage> {
  return readUsage(usage) ?? {};
}

function add(left: number | undefined, right: number | undefined): number | undefined {
  return left === undefined && right === undefined ? undefined : (left ?? 0) + (right ?? 0);
}

function plus(sum: AgentUsage | undefined, one: AgentUsage): AgentUsage {
  const cacheReadTokens = add(sum?.cacheReadTokens, one.cacheReadTokens);
  const cacheWriteTokens = add(sum?.cacheWriteTokens, one.cacheWriteTokens);
  return {
    inputTokens: (sum?.inputTokens ?? 0) + one.inputTokens,
    outputTokens: (sum?.outputTokens ?? 0) + one.outputTokens,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
  };
}

/**
 * The sum of the token fields of all `agent-run-end` events (AC-608.9). The first and the repair run of a unit have one event each, so both count.
 * It gives `undefined` when no event has tokens or the sum is 0, because a run that used nothing is not a number worth showing.
 */
export function usageOfEvents(events: readonly RunLogEvent[]): AgentUsage | undefined {
  let sum: AgentUsage | undefined;
  for (const event of events) {
    const one = event.kind === 'agent-run-end' ? readUsage(event) : undefined;
    if (one !== undefined) sum = plus(sum, one);
  }
  if (sum === undefined) return undefined;
  return sum.inputTokens + sum.outputTokens + (sum.cacheReadTokens ?? 0) + (sum.cacheWriteTokens ?? 0) === 0 ? undefined : sum;
}

function grouped(value: number): string {
  return value.toLocaleString('en-US');
}

/** The usage as plain text, for example `12,345 input, 678 output, 35,229 cache read`. A cache number of 0 is left out. It has no money sign. */
export function formatUsage(usage: AgentUsage): string {
  const parts = [`${grouped(usage.inputTokens)} input`, `${grouped(usage.outputTokens)} output`];
  if ((usage.cacheReadTokens ?? 0) > 0) parts.push(`${grouped(usage.cacheReadTokens ?? 0)} cache read`);
  if ((usage.cacheWriteTokens ?? 0) > 0) parts.push(`${grouped(usage.cacheWriteTokens ?? 0)} cache write`);
  return parts.join(', ');
}
