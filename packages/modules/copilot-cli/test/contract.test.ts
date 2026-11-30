import { describe } from 'node:test';
import { dirname, join } from 'node:path';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describeAgentRunnerContract, describeModuleProviderContract } from '@railhand/core-testkit';
import provider, { createCopilotRunner } from '../src/index.ts';
import { installFakeCopilot } from './helpers/fake-copilot.ts';
import { makeContext } from './helpers/setup.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT = join(HERE, 'fixtures');

describe('TC-1311 copilot-cli contracts', () => {
  // One contract run for each CLI version that has recorded (or hand-written) fixtures.
  for (const version of readdirSync(FIXTURE_ROOT, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
    describeAgentRunnerContract(`runner with the fixtures of CLI ${version}`, async ({ root }) => {
      const fake = await installFakeCopilot(join(root, 'bin'), { fixture: join(FIXTURE_ROOT, version, 'success.jsonl'), version: `GitHub Copilot CLI ${version}.` });
      return createCopilotRunner({ ctx: await makeContext(), command: fake.command });
    });
  }

  describeModuleProviderContract('module provider', () => provider, {
    packageDir: join(HERE, '..'),
    validConfig: { copilotCli: {} },
  });
});
