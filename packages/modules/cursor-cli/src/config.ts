import { z } from 'zod';

/** The name of the main program. When it is not found, the module tries `FALLBACK_COMMAND`. */
export const DEFAULT_COMMAND = 'agent';
/** The older name of the Cursor CLI program (AC-1303.1). */
export const FALLBACK_COMMAND = 'cursor-agent';

/** The `cursorCli` config block (agent-modules section 3). */
export const CursorCliBlockSchema = z.strictObject({
  /** The program to start. A name on `PATH` or an absolute path. */
  command: z.string().min(1).default(DEFAULT_COMMAND),
});
export type CursorCliBlock = z.infer<typeof CursorCliBlockSchema>;

/** The schema of the module: the blocks of `configKeys`, strict. */
export const CursorCliConfigSchema = z.strictObject({
  cursorCli: CursorCliBlockSchema.default({ command: DEFAULT_COMMAND }),
});
export type CursorCliConfig = z.infer<typeof CursorCliConfigSchema>;
