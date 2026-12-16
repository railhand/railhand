import type { CheckResult, ModuleInstance, ModuleProvider, RunMode } from '@railhand/core-api';
import { checkPi } from './check.ts';
import { PiConfigSchema, type PiBlock, type PiConfig } from './config.ts';
import { createPiRunner } from './runner.ts';

export { buildArgs, agentDirOf, LOCAL_PROVIDER, type PiArgsConfig } from './args.ts';
export { PiBlockSchema, PiConfigSchema, refusedFlag, type PiBlock, type PiConfig } from './config.ts';
export { findUnknownFlags, flagsOf } from './flags.ts';
export { piModelsJson, type PiModelEntry, type PiModelsFile } from './models-json.ts';
export { CAPABILITIES, createPiRunner, parseVersion, type PiRunnerOptions, type RunnerContext } from './runner.ts';
export { parseStream, PiStreamParser, type PiStreamSummary } from './stream.ts';
export { decideOutcome, type Decision, type Finished, type OutcomeRules, type StopLimit } from './outcome.ts';

/** Makes regular expressions from the patterns of the config. The config schema already checked that each one compiles. */
function toPatterns(sources: readonly string[]): RegExp[] {
  return sources.map((source) => new RegExp(source, 'i'));
}

/** Modes in which `pi` cannot use the login of a person, so `authEnv` and `provider` are required without a local model (AC-1311.1). */
function needsAuthEnv(mode: RunMode): boolean {
  return mode === 'github-actions' || mode === 'service';
}

/** The first problem of the block for this mode, or `undefined` (AC-1311.1). */
function blockProblem(block: PiBlock, mode: RunMode, hasLocalModel: boolean): string | undefined {
  if (block.authEnv !== undefined && block.provider === undefined) return 'pi.provider is required when pi.authEnv is set. Name the provider of the key, for example anthropic';
  if (needsAuthEnv(mode) && !hasLocalModel) {
    if (block.authEnv === undefined) return `pi.authEnv is required in mode ${mode}. Name the variable that holds the key of the provider`;
    if (block.provider === undefined) return `pi.provider is required in mode ${mode}`;
  }
  return undefined;
}

const checks = new WeakMap<ModuleInstance, () => Promise<CheckResult>>();

const provider: ModuleProvider<PiConfig> = {
  id: 'pi',
  configSchema: PiConfigSchema,
  create(config, ctx) {
    const block: PiBlock = config.pi;
    const allLocal = ctx.localModel !== undefined && ctx.localModel.roles === undefined;
    const problem = blockProblem(block, ctx.mode, allLocal);
    if (problem !== undefined) return Promise.reject(ctx.error('permanent', problem));
    const runner = createPiRunner({
      ctx,
      command: block.command,
      ...(block.provider === undefined ? {} : { provider: block.provider }),
      ...(block.authEnv === undefined ? {} : { authEnv: block.authEnv }),
      ...(block.tools === undefined ? {} : { tools: block.tools }),
      extraArgs: block.extraArgs,
      authPatterns: toPatterns(block.authPatterns ?? []),
      transientPatterns: toPatterns(block.transientPatterns ?? []),
    });
    const instance: ModuleInstance = { adapters: [{ port: 'AgentRunner', id: 'pi', adapter: runner }] };
    checks.set(instance, () => checkPi(ctx, block));
    return Promise.resolve(instance);
  },
  check(instance) {
    const run = checks.get(instance);
    return run === undefined ? Promise.resolve({ ok: false, message: 'This instance was not made by the pi module' }) : run();
  },
};

export default provider;
