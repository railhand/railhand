import { z } from 'zod';

/** The `claudeCode` config block (agent-modules section 3). */
export const ClaudeCodeBlockSchema = z.strictObject({
  /** The program to start. A name on `PATH` or an absolute path. */
  command: z.string().min(1).default('claude'),
  /** The name of the environment variable that holds the credential (FR-203). */
  authEnv: z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'Must be an environment variable name such as ANTHROPIC_API_KEY').optional(),
  /** Added at the end of every call. */
  extraArgs: z.array(z.string()).default([]),
});
export type ClaudeCodeBlock = z.infer<typeof ClaudeCodeBlockSchema>;

/** The schema of the module: the blocks of `configKeys`, strict. */
export const ClaudeCodeConfigSchema = z.strictObject({
  claudeCode: ClaudeCodeBlockSchema.default({ command: 'claude', extraArgs: [] }),
});
export type ClaudeCodeConfig = z.infer<typeof ClaudeCodeConfigSchema>;
