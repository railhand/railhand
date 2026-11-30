import { z } from 'zod';

/** One coding task of a plan. */
export const PlanTaskSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string(),
  requirementIds: z.array(z.string()),
  testCaseIds: z.array(z.string()),
  /** The files that the task changes. */
  touches: z.array(z.string()),
  /** IDs of the tasks that must be done first. */
  dependsOn: z.array(z.string()),
});
export type PlanTask = z.infer<typeof PlanTaskSchema>;

/** Output of `write-plan` and `fix-plan`. */
export const PlanSchema = z.strictObject({
  /** The Markdown of the plan. */
  plan: z.string(),
  tasks: z.array(PlanTaskSchema),
});
export type Plan = z.infer<typeof PlanSchema>;
