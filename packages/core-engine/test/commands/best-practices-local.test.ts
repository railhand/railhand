import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestPracticesCommand } from '../../src/commands/best-practices.ts';
import type { BestPracticesCommandDeps } from '../../src/commands/best-practices.ts';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { makeRig, MemoryProvider } from '../knowledge/service-helpers.ts';
import { output } from './helpers.ts';

class Writable extends MemoryProvider {
  write(): Promise<void> {
    return Promise.resolve();
  }
}

test('TC-633 update exits with code 2 and the text of AC-608.5 while localModel is set', async (t) => {
  const rig = await makeRig(t);
  const config = CoreConfigSchema.parse({});
  const deps: BestPracticesCommandDeps = {
    workDir: rig.root,
    mode: 'local',
    config: { knowledge: config.knowledge, bestPractices: config.bestPractices },
    clock: rig.clock,
    provider: new Writable(),
    webSearch: true,
    localModel: true,
    units: rig.units,
    scan: () => Promise.resolve({ clean: true }),
  };
  const io = output();
  assert.equal(await bestPracticesCommand(['update', 'java'], deps, io), 2);
  assert.equal(io.errors.join('\n'), 'best-practices update needs web search. A local model has no web search. Run it with a config without localModel');
  assert.equal(rig.units.count('update'), 0);
});
