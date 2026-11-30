import type { CheckResult, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { checkCopilotCli } from './check.ts';
import { CopilotCliConfigSchema, type CopilotCliBlock, type CopilotCliConfig } from './config.ts';
import { createCopilotRunner } from './runner.ts';

export { buildArgs, shortPrompt, skillsEnv, SKILLS_ENV, SKILLS_DIR, type ArgsConfig } from './args.ts';
export { CopilotCliBlockSchema, CopilotCliConfigSchema, type CopilotCliBlock, type CopilotCliConfig } from './config.ts';
export { createCopilotRunner, type CopilotRunnerOptions, type RunnerContext } from './runner.ts';
export { parseStream, StreamParser, type StreamSummary } from './stream.ts';

const checks = new WeakMap<ModuleInstance, () => Promise<CheckResult>>();

const provider: ModuleProvider<CopilotCliConfig> = {
  id: 'copilot-cli',
  configSchema: CopilotCliConfigSchema,
  create(config, ctx) {
    const block: CopilotCliBlock = config.copilotCli;
    const runner = createCopilotRunner({ ctx, command: block.command, extraArgs: block.extraArgs });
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
