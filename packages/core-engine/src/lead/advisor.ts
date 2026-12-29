import { LeadDecisionSchema, OrchError } from '@railhand/core-api';
import type { Incident, LeadAdvisor, LeadDecision, LeadDecisionAction } from '@railhand/core-api';
import type { UnitService } from '../engine/services.ts';
import { unitFamily } from './failures.ts';
import type { Counters, Failure, LeadConfig, LeadRule, LeadStory } from './types.ts';

/**
 * The actions that the advisor may choose for this failure (AC-704.3). At the round limit only `block` is left.
 * A `replan` is allowed `limits.maxFixRounds` times for one part.
 */
export function allowedActions(failure: Failure, counters: Counters, cfg: Pick<LeadConfig, 'maxFixRounds'>): LeadDecisionAction[] {
  if (counters.fixRounds >= cfg.maxFixRounds) return ['block'];
  const actions: LeadDecisionAction[] = ['retry', 'retry-with-hint'];
  if (failure.planProblem !== undefined && counters.replans < cfg.maxFixRounds) actions.push('replan');
  actions.push('wait', 'block');
  return actions;
}

/** The result of `reviewAdvice`: the checked decision and the rule that made the last change. */
export interface ReviewedAdvice {
  decision: LeadDecision;
  rule: LeadRule;
}

function toBlock(decision: LeadDecision, reason: string, rule: LeadRule): ReviewedAdvice {
  return { decision: { action: 'block', reason, report: decision.report }, rule };
}

/**
 * Checks the advice of the advisor and turns what is not allowed into `block` (AC-704.3, AC-702.4).
 * A `wait` is cut to `teamLead.maxWaitMinutes`. The advice is judged against `now`.
 */
export function reviewAdvice(decision: LeadDecision, failure: Failure, counters: Counters, cfg: Pick<LeadConfig, 'maxFixRounds' | 'maxWaitMinutes'>, now: Date = new Date(failure.time)): ReviewedAdvice {
  const allowed = allowedActions(failure, counters, cfg);
  if (!allowed.includes(decision.action)) {
    const atLimit = counters.fixRounds >= cfg.maxFixRounds;
    const replanLimit = decision.action === 'replan' && failure.planProblem !== undefined && counters.replans >= cfg.maxFixRounds;
    if (replanLimit) return toBlock(decision, `The part was replanned ${String(counters.replans)} times (limit ${String(cfg.maxFixRounds)}), so "replan" is not allowed.`, 'LEAD-LIMIT');
    const reason = atLimit ? `The fix loop used ${String(counters.fixRounds)} rounds (limit ${String(cfg.maxFixRounds)}), so "${decision.action}" is not allowed.` : `The advice "${decision.action}" is not allowed for this failure.`;
    return toBlock(decision, reason, atLimit ? 'LEAD-LIMIT' : 'ai');
  }
  if (decision.action === 'retry-with-hint' && (decision.hint === undefined || decision.hint.trim() === '')) {
    return toBlock(decision, 'The advice "retry-with-hint" has no hint.', 'ai');
  }
  if (decision.action === 'wait') {
    const latest = now.getTime() + cfg.maxWaitMinutes * 60_000;
    const asked = decision.waitUntil === undefined ? now.getTime() + Math.min(10, cfg.maxWaitMinutes) * 60_000 : Date.parse(decision.waitUntil);
    const until = new Date(Math.min(Number.isNaN(asked) ? latest : asked, latest)).toISOString();
    return { decision: { ...decision, waitUntil: until }, rule: 'ai' };
  }
  return { decision, rule: 'ai' };
}

/** The test seam of AC-704.3: `checkAdvice(decision, failure, counters, cfg)`. */
export function checkAdvice(decision: LeadDecision, failure: Failure, counters: Counters, cfg: Pick<LeadConfig, 'maxFixRounds' | 'maxWaitMinutes'>, now?: Date): LeadDecision {
  return reviewAdvice(decision, failure, counters, cfg, now).decision;
}

/** The facts that the incident needs besides the failure. */
export interface IncidentFacts {
  counters: Counters;
  story: Pick<LeadStory, 'decisions'>;
  cfg: Pick<LeadConfig, 'maxFixRounds' | 'maxAdviceCalls' | 'maxTransientRetries' | 'maxLogLines'>;
  /** Hides secrets. It must be the masking helper of the process. */
  mask: (text: string) => string;
}

/** The last lines of a text. */
export function lastLines(text: string, max: number): string {
  const lines = text.split('\n');
  return lines.length <= max ? text : lines.slice(-max).join('\n');
}

/** Builds the incident of a failure (AC-704.2). The log excerpt is masked and then cut to `maxLogLines`, so the cut cannot divide a secret. */
export function buildIncident(failure: Failure, facts: IncidentFacts): Incident {
  const { counters, cfg } = facts;
  const family = unitFamily(failure.unitId);
  const last = facts.story.decisions.filter((decision) => unitFamily(decision.unit) === family).slice(-5);
  const incident: Incident = {
    story: failure.storyKey,
    step: failure.step,
    state: failure.state,
    errorKind: failure.kind,
    message: facts.mask(failure.message),
    logExcerpt: lastLines(facts.mask(failure.logExcerpt ?? ''), cfg.maxLogLines),
    counters: { fixRounds: counters.fixRounds, adviceCalls: counters.adviceCalls, transientRetries: counters.transientRetries, restarts: counters.restarts, replans: counters.replans },
    limitsLeft: {
      fixRounds: Math.max(0, cfg.maxFixRounds - counters.fixRounds),
      adviceCalls: Math.max(0, cfg.maxAdviceCalls - counters.adviceCalls),
      transientRetries: Math.max(0, cfg.maxTransientRetries - counters.transientRetries),
    },
    lastDecisions: last.map((decision) => facts.mask(`${decision.time} ${decision.rule} ${decision.action}: ${decision.reason}`)),
    allowedActions: allowedActions(failure, counters, cfg),
  };
  if (failure.partNumber !== undefined) incident.part = failure.partNumber;
  if (failure.planProblem !== undefined) incident.planProblem = failure.planProblem;
  return incident;
}

/** The text of the incident file, as the prompt `lead-triage` reads it (AC-704.2). */
export function renderIncident(incident: Incident, options: { maxLogLines: number; mask: (text: string) => string }): string {
  const log = lastLines(options.mask(incident.logExcerpt), options.maxLogLines);
  const lines = [
    `story: ${incident.story}`,
    ...(incident.part === undefined ? [] : [`part: ${String(incident.part)}`]),
    `step: ${incident.step}`,
    `state: ${incident.state}`,
    `error kind: ${incident.errorKind}`,
    `message: ${options.mask(incident.message)}`,
    `counters: ${JSON.stringify(incident.counters)}`,
    `limits left: ${JSON.stringify(incident.limitsLeft)}`,
    `allowed actions: ${incident.allowedActions.join(', ')}`,
    ...(incident.planProblem === undefined ? [] : [`plan problem: ${incident.planProblem.reason} (missing: ${incident.planProblem.missing.join(', ')})`]),
    'last decisions:',
    ...(incident.lastDecisions.length === 0 ? ['- none'] : incident.lastDecisions.map((text) => `- ${options.mask(text)}`)),
    'log excerpt:',
    log,
  ];
  return lines.join('\n');
}

/** The advisor `none`: every question becomes `block` (AC-704.1). */
export class NoneAdvisor implements LeadAdvisor {
  readonly id = 'none';

  advise(incident: Incident): Promise<LeadDecision> {
    return Promise.resolve({ action: 'block', reason: 'No advisor is set (teamLead.advisor: none).', report: `The Team Lead has no advisor. The step ${incident.step} of ${incident.story} stopped with: ${incident.message}` });
  }
}

/** Settings of the `agent` advisor. */
export interface AgentAdvisorOptions {
  /** At most this many lines of the log go to the prompt (`teamLead.maxLogLines`). */
  maxLogLines: number;
  /** The story folder, the base of the run directory. */
  baseDirOf: (storyKey: string) => string;
  /** Hides secrets (the shared `Masker`). */
  mask?: (text: string) => string;
}

/**
 * The advisor `agent` (AC-704.1). It makes one run of the prompt `lead-triage` and returns the decision.
 * The tool profile `read-only`, the turn and cost limits (`teamLead.maxTurns`, `teamLead.maxCostUsd`) and the model
 * of `roles.team-lead.model` come from the unit runner. It never reuses a session. A failed run rejects, so the caller can
 * turn it into `block` (AC-704.4).
 */
export class AgentAdvisor implements LeadAdvisor {
  readonly id = 'agent';
  readonly #units: UnitService;
  readonly #options: AgentAdvisorOptions;

  constructor(units: UnitService, options: AgentAdvisorOptions) {
    this.#units = units;
    this.#options = options;
  }

  async advise(incident: Incident, signal: AbortSignal): Promise<LeadDecision> {
    const mask = this.#options.mask ?? ((text: string): string => text);
    const text = renderIncident(incident, { maxLogLines: this.#options.maxLogLines, mask });
    const round = Math.max(1, incident.counters.adviceCalls ?? 1);
    const result = await this.#units.run({
      storyKey: incident.story,
      promptId: 'lead-triage',
      round,
      variables: { incident: text },
      baseDir: this.#options.baseDirOf(incident.story),
      signal,
    });
    if (!result.ok) throw result.error;
    const parsed = LeadDecisionSchema.safeParse(result.result);
    if (!parsed.success) throw new OrchError('agent', 'The advisor gave a result that is not valid', { system: 'team-lead' });
    return parsed.data;
  }
}
