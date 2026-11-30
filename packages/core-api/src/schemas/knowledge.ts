import { z } from 'zod';

/** Output of `analyze-repository`: the full Markdown of each knowledge file. */
export const RepoKnowledgeSchema = z.strictObject({
  profile: z.string(),
  standards: z.string(),
  limitations: z.string(),
  glossary: z.string(),
  /** Differences from the best-practices library that a person should know. */
  differences: z.array(z.string()),
});
export type RepoKnowledge = z.infer<typeof RepoKnowledgeSchema>;

/** Output of `refresh-knowledge` and `fix-profile`. */
export const KnowledgeRefreshSchema = z.strictObject({
  changed: z.boolean(),
  content: z.string().optional(),
  changeLogLine: z.string().optional(),
});
export type KnowledgeRefresh = z.infer<typeof KnowledgeRefreshSchema>;

/** One file of a best-practices update. */
export const BestPracticesFileSchema = z.strictObject({
  path: z.string(),
  content: z.string(),
});
export type BestPracticesFile = z.infer<typeof BestPracticesFileSchema>;

/** Output of `update-best-practices`. */
export const BestPracticesUpdateSchema = z.strictObject({
  changed: z.boolean(),
  files: z.array(BestPracticesFileSchema),
  changeLogLine: z.string().optional(),
});
export type BestPracticesUpdate = z.infer<typeof BestPracticesUpdateSchema>;
