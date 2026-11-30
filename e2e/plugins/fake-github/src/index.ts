import { join } from 'node:path';
import type { AdapterInstance, CheckResult, ModuleContext, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { z } from 'zod';
import { withFaults } from './faults.ts';
import { FileCodeHost } from './host.ts';

/** The entries of the core list `codeHosts` that this module reads. The core schema checks them in full. */
const CodeHostEntrySchema = z.looseObject({ id: z.string().min(1), type: z.string().min(1), botReviewer: z.enum(['copilot', 'none']).default('none') });

/**
 * The blocks of this module. `fakeGithub.remotes` maps `owner/name` to the folder of the bare repository that the harness made.
 * `fakeGithub.botReview: false` makes the host answer "disabled" to a bot review request.
 */
export const FakeGithubConfigSchema = z.strictObject({
  codeHosts: z.array(CodeHostEntrySchema).default([]),
  fakeGithub: z.strictObject({ remotes: z.record(z.string(), z.string()), defaultBranch: z.string().min(1).default('main') }),
});
export type FakeGithubConfig = z.infer<typeof FakeGithubConfigSchema>;

function makeAdapters(config: FakeGithubConfig, ctx: ModuleContext): AdapterInstance[] {
  const remotes = Object.fromEntries(Object.entries(config.fakeGithub.remotes).map(([name, path]) => [name, ctx.paths.expand(path)]));
  return config.codeHosts
    .filter((entry) => entry.type === 'fake-github')
    .map((entry) => ({
      port: 'CodeHost' as const,
      id: entry.id,
      adapter: withFaults(
        new FileCodeHost({ hostId: entry.id, stateFile: join(ctx.dataDir, 'state.json'), remotes, clock: ctx.clock, defaultBranch: config.fakeGithub.defaultBranch }),
        join(ctx.dataDir, 'faults.json'),
      ),
    }));
}

/**
 * The test-only code host module (test-strategy section 3). The code host type is `fake-github`.
 * The state is in `<workDir>/modules/fake-github/state.json` and in the bare remote.
 */
const provider: ModuleProvider<FakeGithubConfig> = {
  id: 'fake-github',
  configSchema: FakeGithubConfigSchema,
  create(config, ctx): Promise<ModuleInstance> {
    return Promise.resolve({ adapters: makeAdapters(config, ctx) });
  },
  check(): Promise<CheckResult> {
    return Promise.resolve({ ok: true, message: 'The fake code host needs no setup' });
  },
};

export default provider;
export { FileCodeHost } from './host.ts';
export * from './state.ts';
export type { Faults } from './faults.ts';
