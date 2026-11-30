import { z } from 'zod';
import { SeveritySchema } from '../domain.ts';

/** Where a finding is in the code. */
export const FindingLocationSchema = z.strictObject({
  path: z.string(),
  line: z.number().int().min(1).optional(),
});
export type FindingLocation = z.infer<typeof FindingLocationSchema>;

/** One problem found by a review. A finding without a rule ID is not valid. */
export const FindingSchema = z.strictObject({
  id: z.string().min(1),
  severity: SeveritySchema,
  ruleId: z.string().min(1),
  location: FindingLocationSchema.optional(),
  quote: z.string(),
  text: z.string(),
  fix: z.string(),
});
export type Finding = z.infer<typeof FindingSchema>;

/** Output of the review prompts. */
export const FindingsSchema = z.strictObject({
  findings: z.array(FindingSchema),
  summary: z.string(),
});
export type Findings = z.infer<typeof FindingsSchema>;
