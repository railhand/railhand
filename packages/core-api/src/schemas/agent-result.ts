import { z } from 'zod';

/** Set when the plan cannot work. The Team Lead decides what happens next. */
export const PlanProblemSchema = z.strictObject({
  reason: z.string(),
  /** Names of the classes, files or functions that the plan needs and that do not exist. */
  missing: z.array(z.string()),
});
export type PlanProblem = z.infer<typeof PlanProblemSchema>;

/** Output of the code prompts (`implement-part`, `fix-gate`, `fix-findings`, `resolve-conflicts`). */
export const AgentResultSchema = z.strictObject({
  summary: z.string(),
  changedFiles: z.array(z.string()).describe('A list of paths from the repository root. Use an empty list when no file changed.'),
  notes: z.array(z.string()).describe('A list of short texts, one note for each item. It is never one text. Use an empty list when there is nothing to say.'),
  planProblem: PlanProblemSchema.optional(),
});
export type AgentResult = z.infer<typeof AgentResultSchema>;
