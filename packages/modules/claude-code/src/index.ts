import type { CheckResult, ModuleInstance, ModuleProvider, ToolProfile } from '@railhand/core-api';
import { checkClaudeCode, needsAuthEnv } from './check.ts';
import { ClaudeCodeConfigSchema, type ClaudeCodeBlock, type ClaudeCodeConfig } from './config.ts';
import { createClaudeCodeRunner } from './runner.ts';

export { buildArgs, processCwd, toolPathRule, type ArgsConfig } from './args.ts';
export { ClaudeCodeBlockSchema, ClaudeCodeConfigSchema, type ClaudeCodeBlock, type ClaudeCodeConfig } from './config.ts';
export { localModelEnv } from './local-model.ts';
export { createClaudeCodeRunner, type ClaudeCodeRunnerOptions, type RunnerContext } from './runner.ts';
export { parseStream, StreamParser, type StreamSummary } from './stream.ts';

/** Makes regular expressions from the patterns of the config. The config schema already checked that each one compiles. */
function toPatterns(sources: readonly string[]): RegExp[] {
  return sources.map((source) => new RegExp(source, 'i'));
}

/** Copies the tool lists of the config without the profiles that it does not set. */
function toToolLists(lists: NonNullable<ClaudeCodeBlock['allowedTools']>): Partial<Record<ToolProfile, string[]>> {
  const result: Partial<Record<ToolProfile, string[]>> = {};
  for (const profile of ['read-only', 'edit-build', 'web-research'] as const) {
    const list = lists[profile];
    if (list !== undefined) result[profile] = list;
  }
  return result;
}

const checks = new WeakMap<ModuleInstance, () => Promise<CheckResult>>();

const provider: ModuleProvider<ClaudeCodeConfig> = {
  id: 'claude-code',
  configSchema: ClaudeCodeConfigSchema,
  create(config, ctx) {
    const block: ClaudeCodeBlock = config.claudeCode;
    const allLocal = ctx.localModel !== undefined && ctx.localModel.roles === undefined;
    if (needsAuthEnv(ctx.mode) && block.authEnv === undefined && !allLocal) {
      return Promise.reject(ctx.error('permanent', `claudeCode.authEnv is required in mode ${ctx.mode}. Name the variable that holds ANTHROPIC_API_KEY or CLAUDE_CODE_OAUTH_TOKEN`));
    }
    const runner = createClaudeCodeRunner({
      ctx,
      command: block.command,
      extraArgs: block.extraArgs,
      allowedTools: toToolLists(block.allowedTools ?? {}),
      authPatterns: toPatterns(block.authPatterns ?? []),
      transientPatterns: toPatterns(block.transientPatterns ?? []),
    });
    const instance: ModuleInstance = { adapters: [{ port: 'AgentRunner', id: 'claude-code', adapter: runner }] };
    checks.set(instance, () => checkClaudeCode(ctx, block));
    return Promise.resolve(instance);
  },
  check(instance) {
    const run = checks.get(instance);
    return run === undefined ? Promise.resolve({ ok: false, message: 'This instance was not made by the claude-code module' }) : run();
  },
};

export default provider;
