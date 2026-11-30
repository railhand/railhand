import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';
import { describeModuleProviderContract, testModuleContext } from '@railhand/core-testkit';
import provider, { JacocoReader } from '../src/index.ts';

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('TC-1505 module provider contract', () => {
  describeModuleProviderContract('coverage-jacoco', () => provider, { packageDir: PACKAGE_DIR });
});

test('TC-1505 create gives one CoverageReader adapter with the format jacoco, and check passes', async () => {
  const instance = await provider.create({}, await testModuleContext({ moduleId: 'coverage-jacoco' }));
  assert.equal(instance.adapters.length, 1);
  const [entry] = instance.adapters;
  assert.ok(entry);
  assert.equal(entry.port, 'CoverageReader');
  assert.equal(entry.id, 'jacoco');
  assert.ok(entry.adapter instanceof JacocoReader);
  assert.equal((await provider.check(instance)).ok, true);
});
