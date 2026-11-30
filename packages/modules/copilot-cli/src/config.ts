import { z } from 'zod';

/** The `copilotCli` config block (agent-modules section 3). */
export const CopilotCliBlockSchema = z.strictObject({
  /** The program to start. A name on `PATH` or an absolute path. */
  command: z.string().min(1).default('copilot'),
  /** Added at the end of every call. */
  extraArgs: z.array(z.string()).default([]),
});
export type CopilotCliBlock = z.infer<typeof CopilotCliBlockSchema>;

/** The schema of the module: the blocks of `configKeys`, strict. */
export const CopilotCliConfigSchema = z.strictObject({
  copilotCli: CopilotCliBlockSchema.default({ command: 'copilot', extraArgs: [] }),
});
export type CopilotCliConfig = z.infer<typeof CopilotCliConfigSchema>;
