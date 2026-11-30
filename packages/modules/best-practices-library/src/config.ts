import { z } from 'zod';

/** The pack package that is read when `dir` is not set. */
export const DEFAULT_PACK = '@railhand/best-practices';

/** The block `bestPracticesLibrary`. */
export const LibraryBlockSchema = z.strictObject({
  pack: z.string().min(1).default(DEFAULT_PACK),
  dir: z.string().min(1).optional(),
  overrideDir: z.string().min(1).optional(),
});
export type LibraryBlock = z.infer<typeof LibraryBlockSchema>;

/** The config of the module: the blocks of `configKeys`, strict (FR-1401). */
export const ConfigSchema = z.strictObject({
  bestPracticesLibrary: LibraryBlockSchema.default({ pack: DEFAULT_PACK }),
});
export type LibraryConfig = z.infer<typeof ConfigSchema>;
