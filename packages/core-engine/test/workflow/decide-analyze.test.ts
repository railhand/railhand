import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../../src/workflow/decide.ts';
import { KEY, buildCfg, buildObs, buildRecord, knowledgeDone, question, readyRecord, review, stepFailed, unitDone } from '../builders.ts';
import { NOW, find, kinds, must } from './helpers.ts';

const cfg = buildCfg();
const URL_IN_TEXT = 'https://github.yourcompany.example/o/r/pull/1';

test('TC-301 decide is pure: the same input gives equal actions and changes no input', () => {
  const record = readyRecord('ANALYZING');
  const obs = buildObs({ outcomes: [unitDone('analyze-requirements', review({ questions: [question('Q-1')] }))] });
  const recordCopy = structuredClone(record);
  const obsCopy = structuredClone(obs);
  const first = decide(record, obs, cfg, NOW);
  const second = decide(record, obs, cfg, NOW);
  assert.ok(first.length > 0);
  assert.deepEqual(first, second);
  assert.deepEqual(record, recordCopy);
  assert.deepEqual(obs, obsCopy);
});

test('TC-307 analyze-requirements without questions and with Gate 0 passed moves to SPEC_DRAFTING', () => {
  const outcome = unitDone('analyze-requirements', review());
  const actions = decide(readyRecord('ANALYZING'), buildObs({ outcomes: [outcome] }), cfg, NOW);
  const state = must(actions, 'set-state');
  assert.equal(state.to, 'SPEC_DRAFTING');
  assert.deepEqual(state.handle, [outcome.id]);
  assert.ok(find(actions, 'write-requirements'));
  assert.equal(find(actions, 'post-questions'), undefined);
});

test('TC-307 the target repository of the result is saved in the record when the story had none', () => {
  const record = readyRecord('ANALYZING');
  delete record.repository;
  const actions = decide(record, buildObs({ outcomes: [unitDone('analyze-requirements', review())] }), cfg, NOW);
  assert.equal(find(actions, 'set-state')?.patch?.repository, 'github:yourcompany/sample');
});

test('TC-2316 Gate 0 saves the canonical repository for an unambiguous short name and writes it to requirements', () => {
  const record = readyRecord('ANALYZING');
  delete record.repository;
  const catalogCfg = buildCfg({ repositories: { catalog: { railhand: 'public:railhand/railhand' } } });
  const outcome = unitDone('analyze-requirements', review({ targetRepository: 'railhand/railhand' }));
  const actions = decide(record, buildObs({ outcomes: [outcome] }), catalogCfg, NOW);
  assert.equal(find(actions, 'post-questions'), undefined);
  const state = must(actions, 'set-state');
  assert.equal(state.to, 'SPEC_DRAFTING');
  assert.equal(state.patch?.repository, 'public:railhand/railhand');
  assert.equal(must(actions, 'write-requirements').review.targetRepository, 'public:railhand/railhand');
});

test('TC-2316 a story with the canonical repository keeps it and gets no needless repository patch', () => {
  const record = readyRecord('ANALYZING', { repository: 'public:railhand/railhand' });
  const catalogCfg = buildCfg({ repositories: { catalog: { railhand: 'public:railhand/railhand' } } });
  const outcome = unitDone('analyze-requirements', review({ targetRepository: 'railhand/railhand' }));
  const actions = decide(record, buildObs({ outcomes: [outcome] }), catalogCfg, NOW);
  assert.equal(find(actions, 'post-questions'), undefined);
  const state = must(actions, 'set-state');
  assert.equal(state.to, 'SPEC_DRAFTING');
  assert.equal(state.patch?.repository, undefined);
  assert.equal(must(actions, 'write-requirements').review.targetRepository, 'public:railhand/railhand');
});

test('TC-303 a new story without knowledge starts with the knowledge step, then the analysis', () => {
  const first = decide(buildRecord('ANALYZING'), buildObs(), cfg, NOW);
  assert.deepEqual(kinds(first), ['prepare-knowledge']);
  assert.equal(find(first, 'prepare-knowledge')?.repository, 'github:yourcompany/sample');
  const ready = knowledgeDone({ status: 'ready', versions: { 'profile.md': 'T1' } });
  const second = decide(buildRecord('ANALYZING'), buildObs({ outcomes: [ready] }), cfg, NOW);
  assert.deepEqual(kinds(second), ['update-record', 'run-unit']);
  assert.deepEqual(find(second, 'update-record')?.patch?.knowledgeVersions, { 'profile.md': 'T1' });
  assert.equal(find(second, 'run-unit')?.promptId, 'analyze-requirements');
  const third = decide(readyRecord('ANALYZING'), buildObs({ rounds: { 'analyze-requirements': 1 } }), cfg, NOW);
  assert.equal(find(third, 'run-unit')?.round, 2);
});

test('TC-303 a story without a known repository runs the analysis first', () => {
  const record = buildRecord('ANALYZING');
  delete record.repository;
  assert.deepEqual(kinds(decide(record, buildObs(), cfg, NOW)), ['run-unit']);
});

test('TC-303 a failed unit waits for the Team Lead and starts nothing', () => {
  const actions = decide(readyRecord('ANALYZING'), buildObs({ outcomes: [stepFailed('analyze-requirements')] }), cfg, NOW);
  assert.deepEqual(actions, []);
});

test('TC-306 kind review with a URL that is not in the story text asks a question', () => {
  const outcome = unitDone('analyze-requirements', review({ kind: 'review', pullRequestUrl: URL_IN_TEXT }));
  const actions = decide(readyRecord('ANALYZING'), buildObs({ outcomes: [outcome] }), cfg, NOW);
  assert.equal(find(actions, 'post-questions')?.round.questions.length, 1);
  assert.equal(find(actions, 'set-state')?.to, 'NEEDS_REFINEMENT');
  assert.ok(!actions.some((action) => action.kind === 'set-state' && action.to === 'REVIEWING'));
});

test('TC-306 kind review with a URL in the story text that a code host accepts starts a review request', () => {
  const outcome = unitDone('analyze-requirements', review({ kind: 'review', pullRequestUrl: URL_IN_TEXT }));
  const issue = { text: `Please review ${URL_IN_TEXT}`, isFinal: false, type: 'Story' };
  const state = must(decide(readyRecord('ANALYZING'), buildObs({ outcomes: [outcome], issue }), cfg, NOW), 'set-state');
  assert.equal(state.to, 'REVIEWING');
  assert.deepEqual(state.patch, { kind: 'review', pullRequestUrl: URL_IN_TEXT });
});

test('TC-306 a URL that no code host accepts is not a review request', () => {
  const foreign = 'https://elsewhere.example/p/1';
  const outcome = unitDone('analyze-requirements', review({ kind: 'review', pullRequestUrl: foreign }));
  const issue = { text: `See ${foreign}`, isFinal: false, type: 'Story' };
  const actions = decide(readyRecord('ANALYZING'), buildObs({ outcomes: [outcome], issue }), cfg, NOW);
  assert.ok(find(actions, 'post-questions'));
});

test('TC-342 a passed Gate 0 without any target repository asks which repository to change', () => {
  const record = readyRecord('ANALYZING');
  delete record.repository;
  const result = review();
  delete result.targetRepository;
  const actions = decide(record, buildObs({ outcomes: [unitDone('analyze-requirements', result)] }), cfg, NOW);
  assert.equal(find(actions, 'post-questions')?.round.questions.length, 1);
  assert.equal(KEY, 'TASK-0001');
});

test('TC-342 a target repository of the result that is not a valid repository reference asks which repository to change', () => {
  const record = readyRecord('ANALYZING');
  delete record.repository;
  const actions = decide(record, buildObs({ outcomes: [unitDone('analyze-requirements', review({ targetRepository: 'github:../x' }))] }), cfg, NOW);
  assert.equal(find(actions, 'post-questions')?.round.questions.at(0)?.id, 'Q-REPOSITORY');
  assert.equal(find(actions, 'set-state')?.patch?.repository, undefined);
});

test('TC-2318 the repository question names the accepted forms', () => {
  const record = readyRecord('ANALYZING');
  delete record.repository;
  const result = review();
  delete result.targetRepository;
  const actions = decide(record, buildObs({ outcomes: [unitDone('analyze-requirements', result)] }), cfg, NOW);
  const context = must(actions, 'post-questions').round.questions[0]?.context ?? '';
  assert.match(context, /repository URL/);
  assert.match(context, /host:owner\/name/);
  assert.match(context, /repositories\.catalog/);
});

test('TC-2318 a saved repository of an unknown code host is not used: no knowledge step, and the question is asked again', () => {
  const record = buildRecord('ANALYZING', { repository: 'githb:yourcompany/sample' });
  assert.deepEqual(kinds(decide(record, buildObs(), cfg, NOW)), ['run-unit']);
  const outcome = unitDone('analyze-requirements', review({ targetRepository: 'github:yourcompany/sample' }));
  const actions = decide(record, buildObs({ outcomes: [outcome] }), cfg, NOW);
  assert.deepEqual(must(actions, 'post-questions').round.questions.map((question) => question.id), ['Q-REPOSITORY']);
});

test('TC-2318 a story after Gate 0 with an SSH URL as repository asks Q-REPOSITORY instead of a knowledge step', () => {
  const record = buildRecord('SPEC_DRAFTING', { repository: 'git@github.com:yourcompany/sample.git' });
  const actions = decide(record, buildObs(), cfg, NOW);
  assert.deepEqual(must(actions, 'post-questions').round.questions.map((question) => question.id), ['Q-REPOSITORY']);
  assert.equal(must(actions, 'set-state').stateBefore, 'SPEC_DRAFTING');
  assert.equal(find(actions, 'prepare-knowledge'), undefined);
});

test('requirements.md names the story kind that Gate 1 checks, also when the analysis says another kind', () => {
  const outcome = unitDone('analyze-requirements', review({ kind: 'feature' }));
  const obs = buildObs({ outcomes: [outcome], issue: { text: 'It fails.', isFinal: false, type: 'Bug' } });
  const actions = decide(readyRecord('ANALYZING', { kind: 'feature' }), obs, cfg, NOW);
  assert.equal(must(actions, 'set-state').patch?.kind, 'bug');
  assert.equal(must(actions, 'write-requirements').review.kind, 'bug');
});
