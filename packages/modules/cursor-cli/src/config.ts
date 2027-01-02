import { z } from 'zod';

/** The name of the main program. When it is not found, the module tries `FALLBACK_COMMAND`. */
export const DEFAULT_COMMAND = 'agent';
/** The older name of the Cursor CLI program (AC-1303.1). */
export const FALLBACK_COMMAND = 'cursor-agent';

/** Tests that a text is a regular expression. The patterns of the config are compiled with this rule. */
function isRegularExpression(source: string): boolean {
  try {
    new RegExp(source, 'i');
    return true;
  } catch {
    return false;
  }
}

/** A pattern of the config: a regular expression as text, matched without regard to case. */
const PatternSchema = z.string().min(1).max(200).refine(isRegularExpression, 'Must be a regular expression');

/** The `cursorCli` config block (agent-modules section 3). */
export const CursorCliBlockSchema = z.strictObject({
  /** The program to start. A name on `PATH` or an absolute path. */
  command: z.string().min(1).default(DEFAULT_COMMAND),
  /** The name of the environment variable that holds a Cursor API key (FR-203). With it, each run has a private home (AC-1303.23). */
  authEnv: z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'Must be an environment variable name such as CURSOR_API_KEY').optional(),
  /** Added at the end of every call (AC-1308.1). */
  extraArgs: z.array(z.string()).optional(),
  /** Texts of an error that mean a login problem, added to the built-in texts (AC-1308.2). */
  authPatterns: z.array(PatternSchema).optional(),
  /** Texts of an error that mean a short problem of the service, added to the built-in texts (AC-1308.2). */
  transientPatterns: z.array(PatternSchema).optional(),
});
export type CursorCliBlock = z.infer<typeof CursorCliBlockSchema>;

/** The schema of the module: the blocks of `configKeys`, strict. */
export const CursorCliConfigSchema = z.strictObject({
  cursorCli: CursorCliBlockSchema.default({ command: DEFAULT_COMMAND }),
});
export type CursorCliConfig = z.infer<typeof CursorCliConfigSchema>;
