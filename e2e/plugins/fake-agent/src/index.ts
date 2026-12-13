import { join } from 'node:path';
import type { CheckResult, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { FakeAgentRunner } from '@railhand/core-testkit';
import { z } from 'zod';

/** The block `fakeAgent` of the config: the scenario file that the fake agent replays. */
export const FakeAgentConfigSchema = z.strictObject({
  fakeAgent: z.strictObject({
    scenario: z.string().min(1),
    /** The APIs for a local model. With it the fake agent can run a model (M7). */
    localModelApis: z.array(z.enum(['anthropic-messages', 'openai-completions'])).optional(),
  }),
});
export type FakeAgentConfig = z.infer<typeof FakeAgentConfigSchema>;

/**
 * The test-only agent module (test-strategy section 3). It replays a scenario with `FakeAgentRunner`.
 * The position of each queue is saved in `<workDir>/modules/fake-agent/position.json` (AC-902.4), so a restart after a kill
 * goes on with the next step.
 */
const provider: ModuleProvider<FakeAgentConfig> = {
  id: 'fake-agent',
  configSchema: FakeAgentConfigSchema,
  create(config, ctx): Promise<ModuleInstance> {
    const runner = new FakeAgentRunner({
      scenarioFile: ctx.paths.expand(config.fakeAgent.scenario),
      stateFile: join(ctx.dataDir, 'position.json'),
      ...(config.fakeAgent.localModelApis === undefined ? {} : { capabilities: { model: true, localModelApis: config.fakeAgent.localModelApis } }),
    });
    return Promise.resolve({ adapters: [{ port: 'AgentRunner', id: 'fake-agent', adapter: runner }] });
  },
  check(): Promise<CheckResult> {
    return Promise.resolve({ ok: true, message: 'The fake agent needs no setup' });
  },
};

export default provider;
