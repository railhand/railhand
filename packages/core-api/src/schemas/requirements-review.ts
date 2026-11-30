import { z } from 'zod';
import { StoryKindSchema } from '../domain.ts';
import { QuestionSchema, RequirementIdSchema } from './common.ts';

/** One numbered need of a story. */
export const RequirementSchema = z.strictObject({
  id: RequirementIdSchema,
  text: z.string(),
  acceptanceCriteria: z.array(z.string()),
});
export type Requirement = z.infer<typeof RequirementSchema>;

/** One check of the Definition of Ready (Gate 0). */
export const DorCheckSchema = z.strictObject({
  id: z.string().min(1),
  passed: z.boolean(),
  note: z.string(),
});
export type DorCheck = z.infer<typeof DorCheckSchema>;

/** Output of `analyze-requirements`. */
export const RequirementsReviewSchema = z.strictObject({
  /** The analysis never finds a `pr-fix` story. The story file declares it (AC-321.1). */
  kind: StoryKindSchema.exclude(['pr-fix']),
  pullRequestUrl: z.string().optional(),
  targetRepository: z.string().optional(),
  relatedRepositories: z.array(z.string()),
  requirements: z.array(RequirementSchema),
  dorChecks: z.array(DorCheckSchema),
  questions: z.array(QuestionSchema),
  glossaryConflicts: z.array(z.string()),
});
export type RequirementsReview = z.infer<typeof RequirementsReviewSchema>;
