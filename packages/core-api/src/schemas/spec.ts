import { z } from 'zod';
import { QuestionSchema } from './common.ts';

/**
 * The slug of a spec part. It is part of a file name (`NN-<slug>.md`) and of a branch name, and it comes from the output of
 * an agent, so only lower case letters, digits and hyphens are allowed (at most 63 characters, no dot, no separator).
 */
export const PART_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** True when the text is a valid part slug. */
export function isPartSlug(slug: string): boolean {
  return PART_SLUG_PATTERN.test(slug);
}

/** One part of a story spec: a slice that can be built, tested and merged alone. */
export const SpecPartSchema = z.strictObject({
  number: z.number().int().min(1),
  title: z.string(),
  slug: z.string().regex(PART_SLUG_PATTERN, 'The slug must use lower case letters, digits and hyphens only (1 to 63 characters)'),
  delivers: z.string(),
  /** The Markdown of the part document. */
  content: z.string(),
  requirementIds: z.array(z.string()),
  acceptanceCriteriaIds: z.array(z.string()),
  testCaseIds: z.array(z.string()),
  /** Numbers of the parts that must be done first. */
  dependsOn: z.array(z.number().int().min(1)),
});
export type SpecPart = z.infer<typeof SpecPartSchema>;

/** One assumption of a spec with its default value. */
export const AssumptionSchema = z.strictObject({
  id: z.string().min(1),
  text: z.string(),
  default: z.string(),
});
export type Assumption = z.infer<typeof AssumptionSchema>;

/** Output of `write-spec` and `fix-spec`. */
export const SpecSchema = z.strictObject({
  /** The Markdown of the root document. */
  index: z.string(),
  parts: z.array(SpecPartSchema),
  assumptions: z.array(AssumptionSchema),
  questions: z.array(QuestionSchema),
});
export type Spec = z.infer<typeof SpecSchema>;
