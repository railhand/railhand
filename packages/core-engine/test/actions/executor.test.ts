import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import type { Notification } from '@railhand/core-api';
import { question, review } from '../builders.ts';
import type { Action } from '../../src/workflow/actions.ts';
import { highestRounds, readOutcomes } from '../../src/actions/outcomes.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';
import { partOf, setupStory } from './part-setup.ts';

const KEY = 'TASK-0001';

function roundActions(): Action[] {
  const round = { round: 1, marker: `railhand:${KEY}:round-1`, questions: [question('Q-1')] };
  const notification = { kind: 'questions' as const, storyKey: KEY, title: 'Questions', action: 'Answer', recipients: [{ id: 'rep', name: 'Rita' }], whereRef: 'story' as const };
  return [
    { kind: 'post-questions', storyKey: KEY, round, roundKind: 'questions', idempotencyKey: round.marker },
    { kind: 'schedule', storyKey: KEY, unit: `${KEY}:reminder:1`, time: '2026-10-30T10:00:00.000Z' },
    { kind: 'notify', storyKey: KEY, notification, idempotencyKey: `railhand:${KEY}:notify-questions-1` },
    { kind: 'set-state', storyKey: KEY, to: 'NEEDS_REFINEMENT', stateBefore: 'ANALYZING', reason: 'round 1', handle: [round.marker], idempotencyKey: 'k1' },
    { kind: 'record-decisions', storyKey: KEY, entries: [{ id: 'DEC-001', questionId: 'Q-1', question: 'Q', answer: 'A' }], idempotencyKey: 'k2' },
  ];
}

test('executor: a batch that runs twice, as after a crash, changes nothing the second time', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  await h.executor.execute(roundActions());
  const first = await h.record(KEY);
  const history = first.history.length;
  await h.executor.execute(roundActions());
  const second = await h.record(KEY);
  assert.equal(second.history.length, history);
  assert.equal(second.counters.refinementRounds, 1);
  assert.equal(second.due.length, 1);
  assert.equal(h.tracker.questionRounds(KEY).length, 1);
  assert.equal(h.notifier.notifications.length, 1);
  assert.equal(((await readFile(join(h.paths.storyDir(KEY), 'decisions.md'), 'utf8')).match(/## DEC-001/g) ?? []).length, 1);
});

test('executor: a repeat of record-decisions after a kill adds no second decision with a new ID (NFR-04)', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  const entry = { questionId: 'Q-1', question: 'Q', answer: 'A' };
  await h.executor.execute([{ kind: 'record-decisions', storyKey: KEY, entries: [{ ...entry, id: 'DEC-001' }], idempotencyKey: 'railhand:TASK-0001:decisions-1' }]);
  // The next tick counts again from the file, so the same answer now gets the next ID.
  await h.executor.execute([{ kind: 'record-decisions', storyKey: KEY, entries: [{ ...entry, id: 'DEC-002' }], idempotencyKey: 'railhand:TASK-0001:decisions-1' }]);
  const text = await readFile(join(h.paths.storyDir(KEY), 'decisions.md'), 'utf8');
  assert.deepEqual(text.match(/## DEC-\d+/g), ['## DEC-001']);
  await h.executor.execute([{ kind: 'record-decisions', storyKey: KEY, entries: [{ ...entry, id: 'DEC-002' }], idempotencyKey: 'railhand:TASK-0001:decisions-2' }]);
  assert.deepEqual((await readFile(join(h.paths.storyDir(KEY), 'decisions.md'), 'utf8')).match(/## DEC-\d+/g), ['## DEC-001', '## DEC-002']);
});

test('TC-352 a decision has the question, the context, all options, the answer and the chosen option', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  const entry = { id: 'DEC-001', questionId: 'Q-1', question: 'Which currency?', context: 'The story names no currency.', options: ['A: USD', 'B (recommended): EUR', 'C: other, please describe'], answer: 'B', chosen: 'EUR' };
  await h.executor.execute([{ kind: 'record-decisions', storyKey: KEY, entries: [entry], idempotencyKey: 'railhand:TASK-0001:decisions-1' }]);
  const text = await readFile(join(h.paths.storyDir(KEY), 'decisions.md'), 'utf8');
  assert.match(text, /## DEC-001\nQuestion Q-1: Which currency\?\nContext: The story names no currency\.\nOptions:\n- A: USD\n- B \(recommended\): EUR\n- C: other, please describe\nAnswer: B\nChosen option: EUR\n/);
});

test('executor: a retry of the sub-task creation finds the existing sub-tasks', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  const plan = { number: 1, title: '[AI] 01 Add endpoint', slug: 'add-endpoint', delivers: 'The endpoint', requirementIds: ['REQ-001'], dependsOn: [], specHash: 'h1' };
  const action: Action = { kind: 'upsert-subtasks', storyKey: KEY, parts: [plan], idempotencyKey: 'k' };
  await h.executor.execute([action, action]);
  assert.deepEqual(h.tracker.subTaskKeys(KEY), [`${KEY}-01`]);
  const record = await h.record(KEY);
  assert.equal(record.parts.length, 1);
  assert.equal(record.parts[0]?.state, 'PLANNING');
  await h.executor.execute([{ ...action, parts: [{ ...plan, title: '[AI] 01 Add the endpoint' }] }]);
  assert.equal((await h.record(KEY)).parts[0]?.title, '[AI] 01 Add the endpoint');
});

test('TC-813 an external write is one run log line with time, user, tool, target, action, storyKey and result (NFR-06)', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  await h.executor.execute(roundActions());
  const writes = (await h.log(KEY)).filter((event) => event.kind === 'external-write');
  const post = writes.find((event) => event.action === 'post-questions');
  assert.deepEqual(Object.keys(post ?? {}).sort(), ['action', 'idempotencyKey', 'kind', 'result', 'storyKey', 'target', 'time', 'tool', 'user']);
  assert.deepEqual([post?.user, post?.tool, post?.storyKey, post?.result], ['jdoe', 'tracker', KEY, 'ok']);
  assert.match(String(post?.time), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.ok(writes.some((event) => event.action === 'set-status NEEDS_REFINEMENT'));
  assert.ok(writes.some((event) => event.action === 'notify'));
});

test('executor: a state change is saved before the tracker status is set and after it', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  const saves: string[] = [];
  h.tracker.setStatus = async (key, target) => {
    saves.push(`status:${(await h.record(key)).state}`);
    return { status: target, labels: [] };
  };
  await h.executor.execute([{ kind: 'set-state', storyKey: KEY, to: 'SPEC_DRAFTING', reason: 'test', idempotencyKey: 'k' }]);
  assert.deepEqual(saves, ['status:SPEC_DRAFTING']);
  assert.equal((await h.record(KEY)).expected.status, 'SPEC_DRAFTING');
});

test('executor: a unit start that throws has the unit ID of the unit and leaves a failed outcome, so the next try is a new round', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  h.knowledge.prepare = () => Promise.reject(new OrchError('transient', 'The code host is down', { system: 'code-host', httpStatus: 503, retryAfterMs: 1000 }));
  const start: Action = { kind: 'prepare-knowledge', storyKey: KEY, repository: 'github:yourcompany/sample', round: 1 };
  const report = await h.executor.execute([start]);
  assert.deepEqual(report.failedStories, [KEY]);
  assert.deepEqual([h.failures.failures[0]?.unitId, h.failures.failures[0]?.step], [`${KEY}:knowledge:1`, 'knowledge']);
  const outcomes = await readOutcomes(h.paths.storyDir(KEY));
  assert.deepEqual(outcomes.map((outcome) => [outcome.id, outcome.step, outcome.ok, outcome.round]), [[`${KEY}:knowledge:1`, 'knowledge', false, 1]]);
  assert.equal(highestRounds(outcomes).knowledge, 1, 'the next try has round 2');
  const gates: Action = { kind: 'run-code-gates', storyKey: KEY, part: 1, stage: 'fix', round: 1 };
  await h.executor.execute([gates]);
  assert.equal(h.failures.failures.at(-1)?.partNumber, 1, 'a failure of a part unit names the part');
  assert.equal((await readOutcomes(h.paths.storyDir(KEY))).at(-1)?.step, 'gates');
});

test('executor: a failed action goes to the Team Lead, stops the story and lets other stories go on', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  await h.start(featureStart({ ref: 'second.md' }));
  h.tracker.postMessage = () => Promise.reject(new OrchError('transient', 'Tracker is down', { system: 'tracker', httpStatus: 503, retryAfterMs: 5000 }));
  const message = (key: string): Action => ({ kind: 'post-message', storyKey: key, message: { marker: `railhand:${key}:m`, body: 'x' }, idempotencyKey: `k-${key}` });
  const report = await h.executor.execute([message(KEY), { kind: 'schedule', storyKey: KEY, unit: 'u', time: '2026-10-30T10:00:00.000Z' }, { kind: 'schedule', storyKey: 'TASK-0002', unit: 'u', time: '2026-10-30T10:00:00.000Z' }]);
  const { stopped, ...counts } = report;
  assert.deepEqual(counts, { executed: 1, skipped: 1, failedStories: [KEY] });
  assert.equal(stopped.stopsPart(KEY), true);
  assert.equal(h.failures.failures.length, 1);
  assert.deepEqual([h.failures.failures[0]?.kind, h.failures.failures[0]?.system, h.failures.failures[0]?.httpStatus, h.failures.failures[0]?.retryAfterMs], ['transient', 'tracker', 503, 5000]);
  assert.equal((await h.record(KEY)).due.length, 0);
  assert.equal((await h.record('TASK-0002')).due.length, 1);
  const failed = (await h.log(KEY)).find((event) => event.kind === 'action-failed');
  assert.equal(failed?.errorKind, 'transient');
  assert.equal((await h.log(KEY)).find((event) => event.action === 'post-message' && event.kind === 'external-write')?.result, 'error: Tracker is down');
});

test('executor: an error that is not an OrchError has kind unknown, and a start without a story folder is still reported', async (t) => {
  const h = await makeHarness(t);
  h.tracker.acceptStart = () => Promise.reject(new Error('disk full'));
  const request = featureStart({ ref: 'inbox/story one.md' });
  const report = await h.executor.execute([{ kind: 'accept-start', request, owner: 'jdoe', idempotencyKey: 'k' }]);
  assert.deepEqual(report.failedStories, ['inbox/story one.md']);
  assert.deepEqual(h.failures.failures.map((failure) => [failure.kind, failure.state]), [['unknown', 'UNKNOWN']]);
});

test('TC-868 an executor without a mask of its own still hides a token in the stack of a bug', async (t) => {
  const h = await makeHarness(t);
  h.tracker.acceptStart = () => Promise.reject(new Error('rejected token ghp_abcdef123456'));
  await h.executor.execute([{ kind: 'accept-start', request: featureStart({ ref: 'inbox/story one.md' }), owner: 'jdoe', idempotencyKey: 'k' }]);
  assert.match(h.failures.failures[0]?.logExcerpt ?? '', /^Error: rejected token \*\*\*\n/);
});

test('executor: a notifier that fails never fails the step, and the notification is tried again later', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  h.notifier.failWith = new Error('desktop is not available');
  const actions = roundActions();
  const report = await h.executor.execute(actions);
  assert.deepEqual(report.failedStories, []);
  assert.ok(!(await h.record(KEY)).handled.commentIds.includes(`railhand:${KEY}:notify-questions-1`));
  assert.equal((await h.record(KEY)).state, 'NEEDS_REFINEMENT');
  h.notifier.failWith = undefined;
  await h.executor.execute(actions);
  assert.equal(h.notifier.notifications.length, 1);
});

test('executor: the place of a notification is the spec link, the story link or the story folder', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  const base = { kind: 'spec-review' as const, storyKey: KEY, title: 't', action: 'a', recipients: [] };
  const make = (notification: Omit<Notification, 'where'> & { where?: string; whereRef?: 'spec-root' | 'story' }, key: string): Action => ({ kind: 'notify', storyKey: KEY, notification, idempotencyKey: key });
  await h.executor.execute([make({ ...base, whereRef: 'spec-root' }, 'n1'), make({ ...base, where: 'https://x.example/y' }, 'n2')]);
  await h.executor.execute([{ kind: 'publish-spec', storyKey: KEY, spec: { index: '# S', parts: [{ number: 1, title: 'P', slug: 'p', content: 'c' }] }, idempotencyKey: 'p1' }, make({ ...base, whereRef: 'spec-root' }, 'n3')]);
  assert.deepEqual(h.notifier.notifications.map((n) => n.where), [h.paths.storyDir(KEY), 'https://x.example/y', 'fake-docs://TASK-0001/index.md']);
});

test('executor: a failed unit is kept as an outcome, goes to the Team Lead and decide starts nothing', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  await h.tick(KEY);
  h.units.failNext('analyze-requirements');
  const run = await h.tick(KEY);
  assert.deepEqual(run.actions.map((action) => action.kind), ['update-record', 'run-unit']);
  assert.equal(h.failures.failures.length, 1);
  const failure = h.failures.failures[0];
  assert.deepEqual([failure?.unitId, failure?.step, failure?.kind, failure?.outcome, failure?.state], [`${KEY}:analyze-requirements:1`, 'analyze-requirements', 'agent', 'stalled', 'ANALYZING']);
  assert.equal((await h.record(KEY)).costUsd, 0.1);
  assert.deepEqual((await h.tick(KEY)).actions, []);
  assert.equal(h.failures.failures.length, 1);
  const handled = await h.record(KEY);
  await h.executor.execute([{ kind: 'update-record', storyKey: KEY, handle: [`${KEY}:analyze-requirements:1`] }]);
  h.units.queue('analyze-requirements', review());
  assert.deepEqual((await h.tick(KEY)).actions.map((action) => action.kind), ['run-unit']);
  assert.equal(h.units.inputs.at(-1)?.round, 2);
  assert.equal(handled.state, 'ANALYZING');
});

test('executor: a gate with the status ERROR is a transient failure and starts no fix round', async (t) => {
  const h = await makeHarness(t);
  const spec = { index: '# S', parts: [{ number: 1, title: 'P', slug: 'p', content: 'c' }] };
  await h.start(featureStart());
  h.gates.queue([{ gate: 1, status: 'ERROR', command: 'x', durationMs: 1, excerpt: 'tail', reason: 'the review run timed out', findings: [] }]);
  await h.executor.execute([{ kind: 'run-gates', storyKey: KEY, gate: 1, round: 1, spec, sections: [], vagueWords: [] }]);
  assert.deepEqual(h.failures.failures.map((failure) => [failure.kind, failure.logExcerpt, failure.unitId]), [['transient', 'tail', `${KEY}:gate-1:1`]]);
});

async function seedKnowledge(h: Harness): Promise<void> {
  const files = join(h.paths.repoDir('sample'), 'knowledge');
  await mkdir(join(files, 'best-practices'), { recursive: true });
  await writeFile(join(files, 'profile.md'), 'PROFILE');
  await writeFile(join(files, 'glossary.md'), 'GLOSSARY');
  await writeFile(join(files, 'best-practices', 'kotlin.md'), 'KOTLIN');
  await writeFile(join(h.paths.storyDir(KEY), 'decisions.md'), '## DEC-001\n');
  h.tracker.addComment(KEY, 'Please use EUR', { id: 'u', name: 'Rita' });
  h.tracker.addForeignLink(KEY, { url: 'https://example.com/doc', relation: 'Relates', title: 'Doc' });
  await h.tracker.attach(KEY, [{ name: '../notes.txt', content: 'short' }, { name: 'big.bin', content: 'x'.repeat(100) }]);
}

test('executor: the run context has the description, comments, links, attachments, knowledge and decisions', async (t) => {
  const locator = { locate: (name: string) => Promise.resolve({ name, path: '/work/sample', origin: 'local' as const }), readFile: () => Promise.reject(new Error('no files')) };
  const h = await makeHarness(t, { locator, maxAttachmentBytes: 20 });
  await h.start(featureStart());
  await seedKnowledge(h);
  await mkdir(join(h.paths.checkoutsDir, '.knowledge', 'github--yourcompany--sample'), { recursive: true });
  // The seeded files have no front matter, so the knowledge step records no version and the units read the current files.
  h.knowledge.queuePrepare({ status: 'ready', versions: {} });
  h.units.queue('analyze-requirements', review());
  await h.tick(KEY);
  await h.tick(KEY);
  const input = h.units.inputs[0];
  assert.ok(input);
  assert.equal(input.baseDir, h.paths.storyDir(KEY));
  assert.match(input.variables.repoKnowledge ?? '', /PROFILE[\s\S]*KOTLIN/);
  assert.match(input.variables.issueText ?? '', /Add a health endpoint/);
  assert.match(input.variables.comments ?? '', /Please use EUR/);
  assert.deepEqual([input.variables.glossary, input.variables.issueKey], ['GLOSSARY', KEY]);
  const files = input.contextFiles ?? [];
  assert.deepEqual(files.map((file) => file.name), ['issue.md', 'comments.md', 'links.md', 'decisions.md', 'repositories.md', 'attachments.md', 'attachments/notes.txt']);
  assert.match(files.find((file) => file.name === 'attachments.md')?.content ?? '', /big\.bin: skipped/);
  assert.match(files.find((file) => file.name === 'repositories.md')?.content ?? '', /sample: .*\.knowledge[\\/]github--yourcompany--sample \(clone\)/);
  assert.equal(await readFile(files.at(-1)?.from ?? '', 'utf8'), 'short');
});

test('executor: two attachments with the same safe name are both saved, the second under a new name', async (t) => {
  const h = await makeHarness(t, { maxAttachmentBytes: 20 });
  await h.start(featureStart());
  await seedKnowledge(h);
  await h.tracker.attach(KEY, [{ name: 'sub/notes.txt', content: 'other' }, { name: 'a b.txt', content: 'third' }, { name: 'a_b.txt', content: 'fourth' }]);
  h.knowledge.queuePrepare({ status: 'ready', versions: {} });
  h.units.queue('analyze-requirements', review());
  await h.tick(KEY);
  await h.tick(KEY);
  const files = (h.units.inputs[0]?.contextFiles ?? []).filter((file) => file.name.startsWith('attachments/'));
  assert.deepEqual(files.map((file) => file.name), ['attachments/notes.txt', 'attachments/notes-2.txt', 'attachments/a_b.txt', 'attachments/a_b-2.txt']);
  const contents = await Promise.all(files.map((file) => readFile(file.from ?? '', 'utf8')));
  assert.deepEqual(contents, ['short', 'other', 'third', 'fourth']);
});

test('executor: report-failure, log and update-record actions', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  const failure = { storyKey: KEY, unitId: `${KEY}:implement-part:1`, step: 'implement-part', state: 'CODING', kind: 'agent' as const, message: 'planProblem', time: '2026-10-28T10:00:00.000Z' };
  await h.executor.execute([
    { kind: 'report-failure', failure },
    { kind: 'log', storyKey: KEY, event: 'knowledge-changed', details: { file: 'profile.md' } },
    { kind: 'update-record', storyKey: KEY, handle: ['x1', 'x1', 'x2'], patch: { repository: 'github:yourcompany/other', kind: 'bug', pullRequestUrl: 'https://github.yourcompany.example/o/r/pull/3', knowledgeVersions: { 'profile.md': 'T2' }, counters: { specFixRounds: 2 } } },
  ]);
  assert.deepEqual(h.failures.failures, [failure]);
  const events = await h.log(KEY);
  assert.equal(events.find((event) => event.kind === 'failure')?.errorKind, 'agent');
  assert.equal(events.find((event) => event.kind === 'knowledge-changed')?.file, 'profile.md');
  const record = await h.record(KEY);
  assert.deepEqual([record.repository, record.kind, record.pullRequestUrl, record.knowledgeVersions, record.counters.specFixRounds], ['github:yourcompany/other', 'bug', 'https://github.yourcompany.example/o/r/pull/3', { 'profile.md': 'T2' }, 2]);
  assert.deepEqual(record.handled.commentIds, ['x1', 'x2']);
});

test('TC-350 a state change that a person asked for clears the request of the tracker, so the same request is not read again', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  const change = (to: 'NEEDS_REFINEMENT' | 'CANCELLED' | 'SPEC_DRAFTING' | 'ANALYZING', reason: string, id: string): Action => ({ kind: 'set-state', storyKey: KEY, to, reason, idempotencyKey: id });
  await h.executor.execute([change('SPEC_DRAFTING', 'spec', 'k1')]);
  assert.deepEqual(h.tracker.calls.of('clearRequest'), []);
  await h.executor.execute([change('NEEDS_REFINEMENT', 'round 1', 'k2')]);
  assert.deepEqual(h.tracker.calls.of('clearRequest').map((call) => call.args), [[KEY]]);
  await h.executor.execute([change('ANALYZING', 'resume', 'k3')]);
  assert.equal(h.tracker.calls.of('clearRequest').length, 2);
  await h.executor.execute([change('CANCELLED', 'cancel', 'k4')]);
  assert.equal(h.tracker.calls.of('clearRequest').length, 3);
});

test('TC-350 a resume of a part clears the request of the tracker, so a part that blocks again stays blocked', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'BLOCKED' })]);
  const change = (to: 'BLOCKED' | 'CODING', reason: string, id: string): Action => ({ kind: 'set-part-state', storyKey: KEY, part: 1, to, reason, idempotencyKey: id });
  await h.executor.execute([change('BLOCKED', 'the gates failed', 'p1')]);
  assert.deepEqual(h.tracker.calls.of('clearRequest'), []);
  await h.executor.execute([change('CODING', 'resume', 'p2')]);
  assert.deepEqual(h.tracker.calls.of('clearRequest').map((call) => call.args), [[KEY]]);
});

test('executor: a failed record save after a good unit keeps the good outcome, and the cost is added later', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  const save = h.state.save.bind(h.state);
  let failing = false;
  h.state.save = (record) => {
    if (!failing) return save(record);
    failing = false;
    return Promise.reject(new OrchError('transient', 'HTTP 503', { system: 'atlassian' }));
  };
  h.units.queue('analyze-requirements', () => {
    failing = true;
    return review({ questions: [question('Q1')] });
  });
  const report = await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'analyze-requirements', round: 1 }]);
  assert.deepEqual(report.failedStories, []);
  assert.deepEqual((await readOutcomes(h.paths.storyDir(KEY))).map((outcome) => [outcome.id, outcome.ok]), [[`${KEY}:analyze-requirements:1`, true]]);
  assert.equal((await h.record(KEY)).costUsd, 0.5);
  assert.deepEqual(h.failures.failures, []);
});

test('TC-742 executor: a step that fails after it saved a good outcome does not replace it with a failed one', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  // A folder where the warnings file goes, so the write after the outcome fails.
  await mkdir(join(h.paths.storyDir(KEY), 'knowledge-warnings.md'), { recursive: true });
  h.knowledge.queuePrepare({ status: 'ready', versions: {}, warnings: ['a library file is old'] });
  const report = await h.executor.execute([{ kind: 'prepare-knowledge', storyKey: KEY, repository: 'github:yourcompany/sample', round: 1 }]);
  assert.deepEqual(report.failedStories, [KEY]);
  assert.deepEqual((await readOutcomes(h.paths.storyDir(KEY))).map((outcome) => [outcome.id, outcome.ok]), [[`${KEY}:knowledge:1`, true]]);
  assert.deepEqual(h.failures.failures, [], 'the unit ended well, so the Team Lead gets no failure of it');
});

test('TC-741 a failed unit of a code host module or of git counts for the code host, so its breaker holds the knowledge units', async (t) => {
  const h = await makeHarness(t, { codeHostModules: ['github'] });
  await h.start(featureStart());
  for (const [round, system] of [[1, 'github'], [2, 'git'], [3, 'claude-code']] as const) {
    h.knowledge.prepare = () => Promise.reject(new OrchError('transient', 'HTTP 503', { system, httpStatus: 503 }));
    await h.executor.execute([{ kind: 'prepare-knowledge', storyKey: KEY, repository: 'github:yourcompany/sample', round }]);
  }
  assert.deepEqual(h.failures.failures.map((failure) => failure.system), ['code-host', 'code-host', 'claude-code']);
});
