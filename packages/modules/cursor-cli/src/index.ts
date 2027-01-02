import type { CheckResult, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { checkCursorCli } from './check.ts';
import { CursorCliConfigSchema, type CursorCliBlock, type CursorCliConfig } from './config.ts';
import { createCursorCliRunner } from './runner.ts';

export { buildArgs, type ArgsConfig } from './args.ts';
export { parseVersion, resolveCommand } from './command.ts';
export { CursorCliBlockSchema, CursorCliConfigSchema, DEFAULT_COMMAND, FALLBACK_COMMAND, type CursorCliBlock, type CursorCliConfig } from './config.ts';
export { CAPABILITIES, createCursorCliRunner, type CursorCliRunnerOptions, type RunnerContext } from './runner.ts';
export { decideOutcome, type Decision, type Finished, type OutcomeRules } from './outcome.ts';
export { parseStream, StreamParser, type StreamSummary } from './stream.ts';

/** Makes regular expressions from the patterns of the config. The config schema already checked that each one compiles. */
function toPatterns(sources: readonly string[]): RegExp[] {
  return sources.map((source) => new RegExp(source, 'i'));
}

const checks = new WeakMap<ModuleInstance, () => Promise<CheckResult>>();

const provider: ModuleProvider<CursorCliConfig> = {
  id: 'cursor-cli',
  configSchema: CursorCliConfigSchema,
  create(config, ctx) {
    const block: CursorCliBlock = config.cursorCli;
    const runner = createCursorCliRunner({
      ctx,
      command: block.command,
      ...(block.authEnv === undefined ? {} : { authEnv: block.authEnv }),
      ...(block.extraArgs === undefined ? {} : { extraArgs: block.extraArgs }),
      authPatterns: toPatterns(block.authPatterns ?? []),
      transientPatterns: toPatterns(block.transientPatterns ?? []),
    });
    const instance: ModuleInstance = { adapters: [{ port: 'AgentRunner', id: 'cursor-cli', adapter: runner }] };
    checks.set(instance, () => checkCursorCli(ctx, block));
    return Promise.resolve(instance);
  },
  check(instance) {
    const run = checks.get(instance);
    return run === undefined ? Promise.resolve({ ok: false, message: 'This instance was not made by the cursor-cli module' }) : run();
  },
};

export default provider;
