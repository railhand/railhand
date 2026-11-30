import { z } from 'zod';

/** The actions that the Team Lead advisor can choose (FR-704). */
export const LEAD_DECISION_ACTIONS = ['retry', 'retry-with-hint', 'fresh-session', 'replan', 'wait', 'block'] as const;
export type LeadDecisionAction = (typeof LEAD_DECISION_ACTIONS)[number];
export const LeadDecisionActionSchema = z.enum(LEAD_DECISION_ACTIONS);

/** Output of `lead-triage`. */
export const LeadDecisionSchema = z.strictObject({
  action: LeadDecisionActionSchema,
  reason: z.string(),
  hint: z.string().max(2000).optional(),
  /** UTC time with `Z`. */
  waitUntil: z.iso.datetime().optional(),
  report: z.string(),
});
export type LeadDecision = z.infer<typeof LeadDecisionSchema>;
