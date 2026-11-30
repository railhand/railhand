import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { bestPracticesDeps, libraryDirOf, withTempBase } from '../../src/cli/best-practices-deps.ts';
import type { CliContext } from '../../src/cli/context.ts';
import type { Runtime } from '../../src/cli/runtime.ts';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import type { Config } from '../../src/config/types.ts';
import type { UnitInput } from '../../src/runs/types.ts';

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

function configOf(block: unknown): Config {
  return { ...CoreConfigSchema.parse({}), ...(block === undefined ? {} : { bestPracticesLibrary: block }) };
}

test('AC-510.4 the library folder is the dir of the block bestPracticesLibrary, and a pack has none', () => {
  assert.equal(libraryDirOf(configOf({ pack: '@railhand/best-practices', dir: '/data/library' })), '/data/library');
  assert.equal(libraryDirOf(configOf({ pack: '@railhand/best-practices' })), undefined);
  assert.equal(libraryDirOf(configOf(undefined)), undefined);
  assert.equal(libraryDirOf(configOf('text')), undefined);
});

test('AC-510.4 the agent runs of an update write below a temporary folder that is removed afterwards, and the dependencies carry the library folder', async (t) => {
  const tmp = await tempDir(t);
  const seen: UnitInput[] = [];
  const runner = {
    run: (input: UnitInput) => {
      seen.push(input);
      return Promise.reject(new Error('stop'));
    },
  };
  const core = CoreConfigSchema.parse({ workDir: join(tmp, 'work') });
  const runtime = { config: configOf({ dir: '/data/library' }), orch: { engine: { core, adapters: {}, services: { units: runner }, baseEnv: {} } } } as unknown as Runtime;
  const ctx = { clock: { now: () => new Date('2026-10-28T10:00:00Z') } } as unknown as CliContext;
  let base = '';
  await withTempBase(tmp, async (baseDir) => {
    base = baseDir;
    const deps = bestPracticesDeps(ctx, runtime, baseDir);
    assert.equal(deps.libraryDir, '/data/library');
    await deps.units?.updateBestPractices({ storyKey: 'best-practices-kotlin', repository: 'kotlin', round: 1, variables: {} });
    assert.equal(await exists(baseDir), true);
  });
  assert.equal(seen[0]?.baseDir, join(base, 'best-practices-kotlin'));
  assert.equal(seen[0].baseDir.startsWith(core.workDir), false);
  assert.equal(await exists(base), false);
});
