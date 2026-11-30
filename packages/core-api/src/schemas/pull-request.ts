import { z } from 'zod';

/** Output of `write-pr-description`. */
export const PrDescriptionSchema = z.strictObject({
  title: z.string(),
  body: z.string(),
});
export type PrDescription = z.infer<typeof PrDescriptionSchema>;

/** Output of `handle-pr-comment`. */
export const PrCommentSchema = z.strictObject({
  action: z.enum(['fix', 'reply']),
  reply: z.string(),
});
export type PrComment = z.infer<typeof PrCommentSchema>;
