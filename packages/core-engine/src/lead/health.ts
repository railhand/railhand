import type { FixLoop, LeadConfig, LeadStory, ReadyUnit } from './types.ts';

/**
 * Tells why a fix loop makes no progress (AC-703.3), or `undefined` when it does.
 * The loop has no progress when two rounds in a row do not lower the number of failed gates plus
 * `CRITICAL` and `HIGH` findings, or when a finding fingerprint of the last round was in an earlier round.
 */
export function noProgressReason(loop: FixLoop): string | undefined {
  if (!loop.open) return undefined;
  const { counts, fingerprints } = loop;
  const last = fingerprints.at(-1) ?? [];
  const earlier = new Set(fingerprints.slice(0, -1).flat());
  const back = last.filter((fingerprint) => earlier.has(fingerprint));
  if (back.length > 0) return `A finding came back after a fix round (fingerprint ${back[0] ?? ''}).`;
  const [a, b, c] = counts.slice(-3);
  if (a !== undefined && b !== undefined && c !== undefined && b >= a && c >= b) {
    return `Two fix rounds in a row did not lower the number of open problems (${String(a)}, ${String(b)}, ${String(c)}).`;
  }
  return undefined;
}

/** The result of the cost check before an agent unit starts (AC-703.5). */
export type BudgetCheck = { status: 'ok' } | { status: 'over'; reason: string } | { status: 'not-verified' };

/** True when a unit can cost money: it runs an agent, and not on a local model. */
export function costsMoney(unit: Pick<ReadyUnit, 'agent' | 'local'>, cfg: Pick<LeadConfig, 'localModel'>): boolean {
  return unit.agent && cfg.localModel !== true && unit.local !== true;
}

/**
 * Checks that the story cost plus the cost limit of one agent unit stays under `limits.maxStoryCostUsd`. `others` is the number
 * of agent units of the story that run or start now. Their cost is not in the story cost yet, so their limits are added too.
 */
export function budgetCheck(story: Pick<LeadStory, 'costUsd'>, unit: Pick<ReadyUnit, 'agent' | 'local'>, cfg: Pick<LeadConfig, 'costReport' | 'agentMaxCostUsd' | 'maxStoryCostUsd' | 'localModel'>, others = 0): BudgetCheck {
  if (!costsMoney(unit, cfg)) return { status: 'ok' };
  if (!cfg.costReport) return { status: 'not-verified' };
  const worst = story.costUsd + (others + 1) * cfg.agentMaxCostUsd;
  if (worst <= cfg.maxStoryCostUsd) return { status: 'ok' };
  const reason = `The story cost is ${story.costUsd.toFixed(2)} USD. One more agent unit can cost ${cfg.agentMaxCostUsd.toFixed(2)} USD, which is over the limit of ${cfg.maxStoryCostUsd.toFixed(2)} USD.`;
  return { status: 'over', reason };
}

/** The marker that says the cost check was `NOT_VERIFIED` for the story, so it is logged once. */
export function budgetMarker(storyKey: string): string {
  return `railhand:${storyKey}:budget-not-verified`;
}

/** The result of the restart check of an orphan unit (AC-703.1, AC-703.4). */
export interface RestartCheck {
  /** True when this restart would reach `limits.maxRestarts`. */
  limit: boolean;
  /** The count after this restart. */
  count: number;
}

/** Counts the cut that the orphan unit had. The unit starts again until the count reaches `limits.maxRestarts`. */
export function restartCheck(story: Pick<LeadStory, 'counters'>, unitId: string, cfg: Pick<LeadConfig, 'maxRestarts'>): RestartCheck {
  const count = (story.counters.restarts[unitId] ?? 0) + 1;
  return { limit: count >= cfg.maxRestarts, count };
}
