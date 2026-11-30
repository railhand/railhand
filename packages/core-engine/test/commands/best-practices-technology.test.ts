import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LibraryFileRef } from '@railhand/core-api';
import { bestPracticesCommand } from '../../src/commands/best-practices.ts';
import type { BestPracticesCommandDeps } from '../../src/commands/best-practices.ts';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { libraryFile, makeRig, MemoryProvider } from '../knowledge/service-helpers.ts';
import { output } from './helpers.ts';

class Writable extends MemoryProvider {
  written: string[] = [];
  write(ref: LibraryFileRef): Promise<void> {
    this.written.push(`${ref.technology}/${ref.file}`);
    return Promise.resolve();
  }
}

test('TC-522 a file of another technology in the agent result is refused and nothing is written', async (t) => {
  const rig = await makeRig(t);
  const config = CoreConfigSchema.parse({});
  const provider = new Writable();
  const deps: BestPracticesCommandDeps = { workDir: rig.root, mode: 'local', config: { knowledge: config.knowledge, bestPractices: config.bestPractices }, clock: rig.clock, provider, webSearch: true, units: rig.units, scan: () => Promise.resolve({ clean: true }) };
  const good = libraryFile('2000-01-01', '### BP-KOTLIN-001 Use val\nText.\n');
  rig.units.updateQueue = [{ ok: true, result: { changed: true, files: [{ path: 'kotlin/common.md', content: good }, { path: 'java/common.md', content: good }] } }];
  const io = output();
  assert.equal(await bestPracticesCommand(['update', 'kotlin', '--version', '2.2'], deps, io), 1);
  assert.match(io.errors.join('\n'), /java\/common\.md is not a file of the technology kotlin/);
  assert.deepEqual(provider.written, []);
});
