import { describe } from 'node:test';
import { dirname, join } from 'node:path';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describeAgentRunnerContract, describeModuleProviderContract } from '@railhand/core-testkit';
import provider, { createClaudeCodeRunner } from '../src/index.ts';
import { installFakeClaude } from './helpers/fake-claude.ts';
import { makeContext } from './helpers/setup.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT = join(HERE, 'fixtures');

describe('TC-1311 claude-code contracts', () => {
  // One contract run for each CLI version that has recorded (or hand-written) fixtures.
  for (const version of readdirSync(FIXTURE_ROOT, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
    describeAgentRunnerContract(`runner with the fixtures of CLI ${version}`, async ({ root }) => {
      const fake = await installFakeClaude(join(root, 'bin'), { fixture: join(FIXTURE_ROOT, version, 'success.jsonl'), version: `${version} (Claude Code)` });
      return createClaudeCodeRunner({ ctx: await makeContext(), command: fake.command });
    });
  }

  describeModuleProviderContract('module provider', () => provider, {
    packageDir: join(HERE, '..'),
    validConfig: { claudeCode: {} },
  });
});
