import type { CheckResult, ModuleInstance, ModuleProvider, ToolProfile } from '@railhand/core-api';
import { checkCopilotCli } from './check.ts';
import { CopilotCliConfigSchema, type CopilotCliBlock, type CopilotCliConfig } from './config.ts';
import { createCopilotRunner } from './runner.ts';

export { buildArgs, shortPrompt, skillsEnv, SKILLS_ENV, SKILLS_DIR, type ArgsConfig } from './args.ts';
export { CopilotCliBlockSchema, CopilotCliConfigSchema, type CopilotCliBlock, type CopilotCliConfig } from './config.ts';
export { createCopilotRunner, type CopilotRunnerOptions, type RunnerContext } from './runner.ts';
export { parseStream, StreamParser, type StreamSummary } from './stream.ts';

/** Makes regular expressions from the patterns of the config. The config schema already checked that each one compiles. */
function toPatterns(sources: readonly string[]): RegExp[] {
  return sources.map((source) => new RegExp(source, 'i'));
}

/** Copies the flag lists of the config without the profiles that it does not set. */
function toToolFlags(lists: NonNullable<CopilotCliBlock['toolFlags']>): Partial<Record<ToolProfile, string[]>> {
  const result: Partial<Record<ToolProfile, string[]>> = {};
  for (const profile of ['read-only', 'edit-build', 'web-research'] as const) {
    const list = lists[profile];
    if (list !== undefined) result[profile] = list;
  }
  return result;
}

const checks = new WeakMap<ModuleInstance, () => Promise<CheckResult>>();

const provider: ModuleProvider<CopilotCliConfig> = {
  id: 'copilot-cli',
  configSchema: CopilotCliConfigSchema,
  create(config, ctx) {
    const block: CopilotCliBlock = config.copilotCli;
    const runner = createCopilotRunner({
      ctx,
      command: block.command,
      extraArgs: block.extraArgs,
      toolFlags: toToolFlags(block.toolFlags ?? {}),
      authPatterns: toPatterns(block.authPatterns ?? []),
      transientPatterns: toPatterns(block.transientPatterns ?? []),
    });
    const instance: ModuleInstance = { adapters: [{ port: 'AgentRunner', id: 'copilot-cli', adapter: runner }] };
    checks.set(instance, () => checkCopilotCli(ctx, block));
    return Promise.resolve(instance);
  },
  check(instance) {
    const run = checks.get(instance);
    return run === undefined ? Promise.resolve({ ok: false, message: 'This instance was not made by the copilot-cli module' }) : run();
  },
};

export default provider;
