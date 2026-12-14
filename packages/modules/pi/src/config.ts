import { z } from 'zod';

/** The name of the main program. */
export const DEFAULT_COMMAND = 'pi';

/** The flags that change the isolation, the tools, the provider, the mode or the session of a run. `extraArgs` must not hold them (AC-1310.3). */
const REFUSED_FLAGS = [
  '--approve', '-a', '--no-approve', '-na', '--extension', '-e', '--no-extensions', '-ne', '--no-mcp', '--agent-dir', '--api-key', '--provider', '--mode',
  '--print', '-p', '--tools', '-t', '--exclude-tools', '-xt', '--no-tools', '-nt', '--no-builtin-tools', '-nbt', '--skill', '--no-skills', '-ns',
  '--no-context-files', '-nc', '--continue', '-c', '--resume', '-r', '--session', '--session-id', '--session-dir', '--no-session', '--fork', '--offline',
] as const;

/** The short flags that take a value, so the value can follow without a space, for example `-efoo`. */
const SHORT_WITH_VALUE = ['-a', '-e', '-t', '-p', '-c', '-r'] as const;

/**
 * The refused flag that an `extraArgs` entry stands for, or `undefined` (AC-1310.3). Three forms are refused: the flag itself,
 * a long flag with `=` and a value, and a short flag from `SHORT_WITH_VALUE` with more characters after it.
 */
export function refusedFlag(entry: string): string | undefined {
  const exact = REFUSED_FLAGS.find((flag) => flag === entry);
  if (exact !== undefined) return exact;
  const head = entry.split('=')[0] ?? entry;
  const long = REFUSED_FLAGS.find((flag) => flag.startsWith('--') && flag === head && entry.includes('='));
  if (long !== undefined) return long;
  if (entry.startsWith('-') && !entry.startsWith('--')) return SHORT_WITH_VALUE.find((flag) => entry.startsWith(flag) && entry.length > flag.length);
  return undefined;
}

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

/** The tool lists of the config. A list replaces the built-in list of its profile. The key `web-research` is not allowed (AC-1315.1). */
const ToolsSchema = z.strictObject({
  'read-only': z.array(z.string().min(1)).optional(),
  'edit-build': z.array(z.string().min(1)).optional(),
});

const ExtraArgsSchema = z.array(z.string()).default([]).superRefine((args, ctx) => {
  for (const [index, entry] of args.entries()) {
    const flag = refusedFlag(entry);
    if (flag !== undefined) {
      ctx.addIssue({ code: 'custom', path: [index], message: `pi.extraArgs must not hold the flag ${flag}, because it changes the isolation, the tools, the provider, the mode or the session of a run` });
    }
  }
});

/** The `pi` config block (FR-1315). */
export const PiBlockSchema = z.strictObject({
  /** The program to start. A name on `PATH` or an absolute path. */
  command: z.string().min(1).default(DEFAULT_COMMAND),
  /** The provider of a cloud run, for example `anthropic`. Required when `authEnv` is set (AC-1311.1). */
  provider: z.string().min(1).optional(),
  /** The name of the environment variable that holds the key of the provider (FR-203). */
  authEnv: z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'Must be an environment variable name such as ANTHROPIC_API_KEY').optional(),
  extraArgs: ExtraArgsSchema,
  tools: ToolsSchema.optional(),
  /** Texts of an error that mean a login problem, added to the built-in rule (AC-1313.2). */
  authPatterns: z.array(PatternSchema).optional(),
  /** Texts of an error that mean a short problem of the service, added to the built-in rule (AC-1313.2). */
  transientPatterns: z.array(PatternSchema).optional(),
});
export type PiBlock = z.infer<typeof PiBlockSchema>;

/** The schema of the module: the blocks of `configKeys`, strict. */
export const PiConfigSchema = z.strictObject({
  pi: PiBlockSchema.default({ command: DEFAULT_COMMAND, extraArgs: [] }),
});
export type PiConfig = z.infer<typeof PiConfigSchema>;
