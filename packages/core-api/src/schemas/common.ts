import { z } from 'zod';

/** One open question for a person. The same shape in `requirements-review` and `spec`. */
export const QuestionSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string(),
  context: z.string(),
  /** The answer choices. Each is a short text. */
  options: z.array(z.string()),
  /** The text of the recommended option. */
  recommended: z.string(),
});
export type Question = z.infer<typeof QuestionSchema>;

/** The ID of a story requirement, for example `REQ-001`. */
export const RequirementIdSchema = z.string().regex(/^REQ-\d+$/, 'Expected an ID like REQ-001');
