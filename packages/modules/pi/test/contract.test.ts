import { describe } from 'node:test';
import { dirname, join } from 'node:path';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describeAgentRunnerContract, describeModuleProviderContract } from '@railhand/core-testkit';
import provider, { createPiRunner } from '../src/index.ts';
import { installFakePi } from './helpers/fake-pi.ts';
import { makeContext } from './helpers/setup.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT = join(HERE, 'fixtures');

describe('TC-1334 pi contracts', () => {
  // One contract run for each success fixture of each CLI version.
  for (const version of readdirSync(FIXTURE_ROOT, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
    for (const file of readdirSync(join(FIXTURE_ROOT, version)).filter((name) => name.startsWith('success-'))) {
      describeAgentRunnerContract(`runner with ${file} of pi ${version}`, async ({ root }) => {
        const fake = await installFakePi(join(root, 'bin'), { fixture: join(FIXTURE_ROOT, version, file), version });
        return createPiRunner({ ctx: await makeContext(), command: fake.command });
      });
    }
  }

  describeModuleProviderContract('module provider', () => provider, {
    packageDir: join(HERE, '..'),
    validConfig: { pi: {} },
  });
});
