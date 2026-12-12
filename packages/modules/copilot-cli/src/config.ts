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

/** The flags of the config, one list for each tool profile. A list replaces the built-in flags of its profile (AC-1308.1). */
const ToolFlagsSchema = z.strictObject({
  'read-only': z.array(z.string().min(1)).optional(),
  'edit-build': z.array(z.string().min(1)).optional(),
  'web-research': z.array(z.string().min(1)).optional(),
});

/** The `copilotCli` config block (agent-modules section 3). */
export const CopilotCliBlockSchema = z.strictObject({
  /** The program to start. A name on `PATH` or an absolute path. */
  command: z.string().min(1).default('copilot'),
  /** Added at the end of every call. */
  extraArgs: z.array(z.string()).default([]),
  /** Replaces the flags that a tool profile adds (`--allow-all-tools`, `--deny-tool shell` and so on). */
  toolFlags: ToolFlagsSchema.optional(),
  /** Texts of an error that mean a login problem, added to the built-in texts (AC-1308.2). */
  authPatterns: z.array(PatternSchema).optional(),
  /** Texts of an error that mean a short problem of the service, added to the built-in texts (AC-1308.2). */
  transientPatterns: z.array(PatternSchema).optional(),
});
export type CopilotCliBlock = z.infer<typeof CopilotCliBlockSchema>;

/** The schema of the module: the blocks of `configKeys`, strict. */
export const CopilotCliConfigSchema = z.strictObject({
  copilotCli: CopilotCliBlockSchema.default({ command: 'copilot', extraArgs: [] }),
});
export type CopilotCliConfig = z.infer<typeof CopilotCliConfigSchema>;
