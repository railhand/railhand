import { z } from 'zod';

/** The `markdown` config block (spec section 3.3). `owner` is an optional addition, see the README. */
export const MarkdownBlockSchema = z.strictObject({
  dir: z.string().min(1).default('~/railhand'),
  keyPrefix: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9]*$/, 'Use letters and digits only, starting with a letter')
    .default('TASK'),
  pollSeconds: z.number().int().min(1).default(60),
  archiveAfterDays: z.number().min(0).default(30),
  owner: z.string().min(1).optional(),
});

/** The config of the module: one entry for each key of `configKeys`. */
export const MarkdownConfigSchema = z.strictObject({
  markdown: MarkdownBlockSchema.default(MarkdownBlockSchema.parse({})),
});
export type MarkdownConfig = z.infer<typeof MarkdownConfigSchema>;

/** The config after `~` is expanded. */
export interface ResolvedConfig {
  dir: string;
  keyPrefix: string;
  pollSeconds: number;
  archiveAfterDays: number;
  /** The owner of a story file without `owner`. */
  owner: string;
}
