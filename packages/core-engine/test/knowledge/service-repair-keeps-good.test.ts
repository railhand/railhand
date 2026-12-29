import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import type { RepoKnowledge } from '@railhand/core-api';
import { runGit } from '@railhand/core-testkit';
import { createKnowledgeUnits } from '../../src/knowledge/units.ts';
import { promptFile } from '../prompts/helpers.ts';
import { makeRunner, runPackFiles, writes } from '../runs/helpers.ts';
import type { Behavior } from '../runs/helpers.ts';
import { knowledge, makeRig, profileText, REPO, STORY } from './service-helpers.ts';

const NO_LOG = (text: string): string => text.replace(/\n## Change log[\s\S]*$/, '\n');
const PHRASE = 'Node.js 24.12 or newer (README.md)';
const ANALYZE_PROMPT = promptFile('analyze-repository', { schema: 'repo-knowledge', variables: ['repoKnowledge', 'maxFileKb'], body: '{{repoKnowledge}} {{maxFileKb}}' });

const answer = (result: RepoKnowledge): Behavior => writes(JSON.stringify(result));

/** The knowledge service on top of the real `UnitRunner`, so the extra check and the one repair run really happen. */
async function analyze(t: Parameters<typeof makeRig>[0], behaviors: Behavior[]) {
  const kit = await makeRunner(t, { behaviors, files: { ...runPackFiles(), 'prompts/knowledge/analyze-repository.md': ANALYZE_PROMPT } });
  const rig = await makeRig(t);
  // The runner guards the checkout with `git`, so the source folder of the fake repository must be a real one.
  rig.git.sync = async (_repo, dir = '') => {
    await mkdir(dir, { recursive: true });
    await runGit(['init', '-b', 'main'], { cwd: dir });
    await runGit(['commit', '--allow-empty', '-m', 'base'], { cwd: dir });
    return rig.git.commit;
  };
  const units = createKnowledgeUnits(kit.runner, { baseDirOf: () => kit.baseDir });
  rig.units.analyze = (call) => units.analyze(call);
  const result = await rig.service.prepare(REPO, STORY);
  const store = rig.service.store(REPO.name);
  const saved: string[] = [];
  for (const kind of ['profile', 'standards', 'limitations', 'glossary']) {
    if ((await store.read(`${kind}.md`)) !== undefined) saved.push(kind);
  }
  return { result, saved, runs: kit.agent.inputs.length, log: rig.logLines.join('\n') };
}

test('TC-527 after a repair that did not help only the bad kind is not saved', async (t) => {
  const bad = knowledge({ standards: NO_LOG(knowledge().standards) });
  const { result, saved, runs, log } = await analyze(t, [answer(bad), answer(bad)]);
  assert.equal(runs, 2);
  assert.deepEqual(saved, ['profile', 'limitations', 'glossary']);
  assert.equal(result.status, 'needs-approval');
  assert.match(log, /standards\.md was not saved: The file has no section/);
});

test('TC-527 a profile that is still bad blocks the story, and the good kinds are saved', async (t) => {
  const bad = knowledge({ profile: NO_LOG(knowledge().profile) });
  const { result, saved } = await analyze(t, [answer(bad), answer(bad)]);
  assert.deepEqual(saved, ['standards', 'limitations', 'glossary']);
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /profile\.md could not be made: profile\.md was not saved/);
});

test('TC-529 a version that is still a phrase after the repair run is saved with the profile', async (t) => {
  const phrase = knowledge({ profile: profileText({}, { technologies: [{ name: 'javascript', version: PHRASE }] }) });
  const { result, saved, runs } = await analyze(t, [answer(phrase), answer(phrase)]);
  assert.equal(runs, 2);
  assert.deepEqual(saved, ['profile', 'standards', 'limitations', 'glossary']);
  assert.equal(result.status, 'needs-approval');
});

test('TC-527 a repair run with a result that fails the schema keeps the good files of the first result', async (t) => {
  const bad = knowledge({ standards: NO_LOG(knowledge().standards) });
  const { result, saved } = await analyze(t, [answer(bad), writes('{"profile": 1}')]);
  assert.deepEqual(saved, ['profile', 'limitations', 'glossary']);
  assert.equal(result.status, 'needs-approval');
});

test('TC-527 results that both fail the schema save nothing', async (t) => {
  const { result, saved } = await analyze(t, [writes('{"profile": 1}'), writes('{"profile": 2}')]);
  assert.deepEqual(saved, []);
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /invalid-result/);
});

test('TC-527 a repair run that did not end normally saves nothing', async (t) => {
  const bad = knowledge({ standards: NO_LOG(knowledge().standards) });
  const { result, saved } = await analyze(t, [answer(bad), () => ({ status: 'failed' })]);
  assert.deepEqual(saved, []);
  assert.equal(result.status, 'blocked');
});
