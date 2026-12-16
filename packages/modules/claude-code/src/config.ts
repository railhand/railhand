import { z } from 'zod';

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

/** The tool lists of the config, one list for each tool profile. A list replaces the built-in list of its profile (AC-1308.1). */
const AllowedToolsSchema = z.strictObject({
  'read-only': z.array(z.string().min(1)).optional(),
  'edit-build': z.array(z.string().min(1)).optional(),
  'web-research': z.array(z.string().min(1)).optional(),
});

/** The `claudeCode` config block (agent-modules section 3). */
export const ClaudeCodeBlockSchema = z.strictObject({
  /** The program to start. A name on `PATH` or an absolute path. */
  command: z.string().min(1).default('claude'),
  /** The name of the environment variable that holds the credential (FR-203). */
  authEnv: z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'Must be an environment variable name such as ANTHROPIC_API_KEY').optional(),
  /** Added at the end of every call. `--bare` is refused, because it drops the login of Claude.ai (D-11). */
  extraArgs: z
    .array(z.string())
    .default([])
    .refine((args) => args.every((arg) => arg !== '--bare' && !arg.startsWith('--bare=')), 'The argument --bare is not allowed (D-11)'),
  /** Replaces the allowed tools of a tool profile. The rule for `result.json` is always added to a run that is not `edit-build` (AC-1308.1). */
  allowedTools: AllowedToolsSchema.optional(),
  /** Texts of an error that mean a login problem, added to the built-in texts (AC-1308.2). */
  authPatterns: z.array(PatternSchema).optional(),
  /** Texts of an error that mean a short problem of the service, added to the built-in status rule (AC-1308.2). */
  transientPatterns: z.array(PatternSchema).optional(),
});
export type ClaudeCodeBlock = z.infer<typeof ClaudeCodeBlockSchema>;

/** The schema of the module: the blocks of `configKeys`, strict. */
export const ClaudeCodeConfigSchema = z.strictObject({
  claudeCode: ClaudeCodeBlockSchema.default({ command: 'claude', extraArgs: [] }),
});
export type ClaudeCodeConfig = z.infer<typeof ClaudeCodeConfigSchema>;
