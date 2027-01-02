import assert from 'node:assert/strict';
import { mkdir, realpath, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { StoryState } from '@railhand/core-api';
import { FakeCodeHost, fixedClock, runGit, tempDir } from '@railhand/core-testkit';
import { relatedContext, saveRelatedNames } from '../../src/actions/related-repositories.ts';
import { RepositoryLocator } from '../../src/repos/locator.ts';
import { StoryRepositories } from '../../src/repos/story-repositories.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';

const KEY = 'TASK-0001';
const LINK = 'https://github.yourcompany.example/yourcompany/schema';

interface Setup {
  h: Harness;
  lib: string;
  cloneRoot: string;
  locator: RepositoryLocator;
  stories: StoryRepositories;
  /** The description of the story as the tracker gives it. */
  text: { value: string };
}

/** A story whose description names the local repository `lib` (on a feature branch) and the link of `schema`. */
async function setup(t: TestContext): Promise<Setup> {
  const root = await realpath(await tempDir(t));
  const lib = join(root, 'dev', 'lib');
  await mkdir(lib, { recursive: true });
  await runGit(['init', '-b', 'snapshot', lib]);
  await writeFile(join(lib, 'README.md'), '# lib\n');
  await runGit(['add', '.'], { cwd: lib });
  await runGit(['commit', '-m', 'first'], { cwd: lib });
  const workDir = join(root, 'work');
  const cloneRoot = join(workDir, 'checkouts');
  const host = await FakeCodeHost.create({ dir: join(root, 'remote'), hostId: 'github', repos: [{ hostId: 'github', owner: 'yourcompany', name: 'schema' }] });
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const locator = new RepositoryLocator({ cloneRoot, mode: 'local', clock, hosts: [host], config: { roots: [], pullDefaultBranch: true, catalog: {}, cacheMaxMb: 5000 } });
  const stories = new StoryRepositories({ cloneRoot, workDir, mode: 'local', home: join(root, 'home'), hosts: [host], catalog: {}, clock });
  const h = await makeHarness(t, { locator, storyRepositories: stories });
  const text = { value: `Use the schema of ${LINK}\n\nRelated repositories: ${lib}` };
  const read = h.tracker.readIssue.bind(h.tracker);
  h.tracker.readIssue = async (key) => ({ ...(await read(key)), text: text.value });
  await h.start(featureStart());
  await mkdir(join(h.paths.checkoutsDir, '.knowledge', 'github--yourcompany--sample'), { recursive: true });
  return { h, lib, cloneRoot, locator, stories, text };
}

function repositoriesOf(h: Harness, index: number): string {
  return h.units.inputs[index]?.contextFiles?.find((file) => file.name === 'repositories.md')?.content ?? '';
}

test('TC-476 spec, plan and implementation units get the repositories of the story, reviews do not', async (t) => {
  const { h, lib, locator, stories, text } = await setup(t);
  const record = await h.record(KEY);
  const declared = { repositories: stories, description: () => Promise.resolve(text.value) };
  for (const prompt of ['analyze-requirements', 'write-spec', 'fix-spec', 'write-plan', 'fix-plan', 'implement-part', 'fix-gate', 'fix-findings', 'resolve-conflicts', 'handle-pr-comment']) {
    const context = await relatedContext(locator, record, h.paths.storyDir(KEY), prompt, declared);
    assert.ok(context.lines.includes(`- lib: ${lib} (local, related)`), prompt);
    assert.match(context.lines.join('\n'), /- schema: .*\.related[\\/]TASK-0001[\\/].*\(clone, related\)/, prompt);
    assert.deepEqual(context.files.map((file) => file.name).sort(), ['related/lib/README.md', 'related/lib/files.txt', 'related/schema/README.md', 'related/schema/files.txt'], prompt);
    assert.deepEqual(context.localPaths, [lib], prompt);
  }
  for (const prompt of ['review-spec', 'review-plan', 'review-code-spec', 'write-pr-description']) {
    assert.deepEqual(await relatedContext(locator, record, h.paths.storyDir(KEY), prompt, declared), { lines: [], files: [] }, prompt);
  }
});

test('TC-393 a repository of a folder of the story is read when the requirements name it, the others are only listed', async (t) => {
  const { h, lib, locator, stories, text } = await setup(t);
  const folder = join(lib, '..');
  const tools = join(folder, 'tools');
  await mkdir(tools);
  await runGit(['init', '-b', 'main', tools]);
  text.value = `Related repositories: ${folder}`;
  await saveRelatedNames(h.paths.storyDir(KEY), ['lib']);
  const context = await relatedContext(locator, await h.record(KEY), h.paths.storyDir(KEY), 'write-spec', { repositories: stories, description: () => Promise.resolve(text.value) });
  assert.deepEqual(context.lines, [`- lib: ${lib} (local, related)`, `- tools: ${tools} (local, in a folder of the story)`]);
  assert.deepEqual(context.files.map((file) => file.name), ['related/lib/README.md', 'related/lib/files.txt']);
  assert.deepEqual(context.localPaths, [lib, tools]);
});

test('TC-558 the units of a part use the declarations of the story units, not a later description', async (t) => {
  const { h, lib, text } = await setup(t);
  h.units.queue('write-spec', {}).queue('write-plan', {});
  await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'write-spec', round: 1 }]);
  assert.ok(repositoriesOf(h, 0).includes(`- lib: ${lib} (local, related)`), repositoriesOf(h, 0));
  text.value = 'The description has no repository now.';
  await h.state.save({ ...(await h.record(KEY)), parts: [{ number: 1, title: 'one', slug: 'one', state: 'PLANNING', specHash: 'x', planVersion: 0, dependsOn: [], counters: { gateRounds: 0, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0 }, findingFingerprints: [], handledThreadIds: [] }] });
  await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'write-plan', round: 1, partNumber: 1 }]);
  assert.ok(repositoriesOf(h, 1).includes(`- lib: ${lib} (local, related)`), repositoriesOf(h, 1));
  assert.match(repositoriesOf(h, 1), /- schema: .*\(clone, related\)/);
});

test('TC-478 a run that changes a local related repository is reported and the change stays', async (t) => {
  const { h, lib } = await setup(t);
  h.units.queue('write-spec', {});
  await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'write-spec', round: 1 }]);
  assert.equal((await h.log(KEY)).some((event) => event.kind === 'related-repository-changed'), false);
  h.units.queue('write-spec', {});
  const run = h.units.run.bind(h.units);
  h.units.run = async (input) => {
    await writeFile(join(lib, 'written.txt'), 'by the agent\n');
    return run(input);
  };
  await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'write-spec', round: 2 }]);
  const events = (await h.log(KEY)).filter((event) => event.kind === 'related-repository-changed');
  assert.deepEqual(events.map((event) => [event.path, event.promptId]), [[lib, 'write-spec']]);
  assert.equal((await stat(join(lib, 'written.txt'))).isFile(), true);
});

test('TC-396 the clones of a story are deleted when the story is done or cancelled', async (t) => {
  for (const [to, gone] of [['BLOCKED', false], ['CANCELLED', true], ['DONE', true]] as [StoryState, boolean][]) {
    const { h, cloneRoot, stories } = await setup(t);
    await stories.resolve(KEY, { folders: [], repositories: [LINK] });
    const folder = join(cloneRoot, '.related', KEY);
    await h.executor.execute([{ kind: 'set-state', storyKey: KEY, to, reason: 'test', idempotencyKey: `${KEY}:${to}` }]);
    const exists = await stat(folder).then(() => true, () => false);
    assert.equal(exists, !gone, to);
  }
});
