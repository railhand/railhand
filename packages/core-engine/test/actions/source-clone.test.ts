import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { KnowledgeAdapter } from '../../src/engine/knowledge-adapter.ts';
import { RepoSources } from '../../src/engine/repo-sources.ts';
import { createSourceGit } from '../../src/knowledge/source-git.ts';
import { RepoNames } from '../../src/repos/names.ts';
import { KeyedMutex } from '../../src/work/keyed-mutex.ts';
import { makeRig } from '../knowledge/service-helpers.ts';
import type { Harness } from './harness.ts';
import { KEY, partOf, setupStory } from './part-setup.ts';

/**
 * A story that passed the knowledge step has no source clone when Railhand was updated, or when `repositories.roots` changed.
 * The step does not run again, so the harness gets the real `ensureSource` of the knowledge adapter.
 */
async function storyWithoutSource(t: TestContext): Promise<Harness> {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'PLANNING' })]);
  const names = new RepoNames(h.workDir, h.paths.checkoutsDir);
  const sources = new RepoSources({ codeHost: (id) => (id === 'github' ? h.codeHost : undefined), names });
  const rig = await makeRig(t);
  const adapter = new KnowledgeAdapter(rig.service, sources, { git: createSourceGit(), mutex: new KeyedMutex(), cloneRoot: h.paths.checkoutsDir });
  h.knowledge.ensureSource = (repository, signal) => adapter.ensureSource(repository, signal);
  return h;
}

test('TC-865 a plan unit syncs the source clone of the repository when it is missing', async (t) => {
  const h = await storyWithoutSource(t);
  h.units.queue('write-plan', {});
  const report = await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'write-plan', round: 1, partNumber: 1 }]);
  assert.deepEqual(report.failedStories, []);
  const checkout = h.units.inputs[0]?.checkout ?? '';
  assert.ok(checkout.includes('.knowledge'), checkout);
  assert.equal(await readFile(join(checkout, 'README.md'), 'utf8'), '# Sample repository\n');
});

test('TC-865 a story unit syncs the missing source clone and names it in repositories.md', async (t) => {
  const h = await storyWithoutSource(t);
  h.units.queue('write-spec', {});
  await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'write-spec', round: 1 }]);
  const repositories = h.units.inputs[0]?.contextFiles?.find((file) => file.name === 'repositories.md')?.content ?? '';
  assert.match(repositories, /- sample: .*\.knowledge.* \(clone\)/);
});

test('TC-865 a source clone that exists is not synced by a unit', async (t) => {
  const h = await storyWithoutSource(t);
  h.units.queue('write-plan', {}, {});
  const plan = (round: number) => h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'write-plan', round, partNumber: 1 }]);
  await plan(1);
  const source = h.units.inputs[0]?.checkout ?? '';
  await writeFile(join(source, 'kept.txt'), 'kept\n');
  await plan(2);
  assert.equal(await readFile(join(source, 'kept.txt'), 'utf8'), 'kept\n', 'a sync would remove the file with git clean');
});

test('TC-866 the source clone of a unit is named by host, owner and repository', async (t) => {
  const h = await storyWithoutSource(t);
  h.units.queue('write-plan', {});
  await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'write-plan', round: 1, partNumber: 1 }]);
  assert.equal(h.units.inputs[0]?.checkout, join(h.paths.checkoutsDir, '.knowledge', 'github--yourcompany--sample'));
});
