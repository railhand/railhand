import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import type { AdapterInstance } from '@railhand/core-api';
import { FakeCodeHost, FakeIssueTracker, FakeStateStore, FakeDocsStore, fixedClock, runGit, tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import type { Config } from '../../src/config/types.ts';
import { prepareEngineConfig } from '../../src/engine/config-defaults.ts';
import { GateAdapter, toReport } from '../../src/engine/gate-adapter.ts';
import { KnowledgeAdapter } from '../../src/engine/knowledge-adapter.ts';
import { pickAdapters } from '../../src/engine/ports.ts';
import { FileProfileService, parseProfileFacts } from '../../src/engine/profile-service.ts';
import { RepoSources } from '../../src/engine/repo-sources.ts';
import { createUnitService, RunningUnits } from '../../src/engine/unit-adapter.ts';
import { modelCredentials } from '../../src/engine/services-build.ts';
import type { GateResult } from '../../src/gates/types.ts';
import { RepoNames } from '../../src/repos/names.ts';
import type { UnitInput, UnitResult } from '../../src/runs/types.ts';
import { createCheckout } from '../../src/work/checkouts.ts';
import { workPaths } from '../../src/work/layout.ts';
import { buildRecord, KEY } from '../builders.ts';
import { FakeUnits } from '../actions/fakes.ts';
import { approveProfileIn } from './profile-helpers.ts';
import { approvalQuestionId, readApprovals } from '../../src/knowledge/approval.ts';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { makeRig } from '../knowledge/service-helpers.ts';

const PROFILE = `---
commands:
  format: npm run format
  fastTest: [npm, test, "--", "{module}"]
  lint: ""
coverageReport: coverage/lcov.info
skipTests: [e2e]
protectedPaths: [deploy/]
timeouts: { fullCheck: 90 }
env: { JAVA_HOME: /opt/jdk, EMPTY: "" }
autonomy: build-only
commitFormat: "feat: {title}"
humanReviewAreas: ["src/security/**"]
---
# Profile
`;

test('the profile facts give the commands, the settings and the environment', () => {
  const facts = parseProfileFacts(PROFILE);
  assert.equal(facts.gate.commands.format, 'npm run format');
  assert.equal(facts.gate.commands.fastTest, 'npm test -- {module}');
  assert.equal(facts.gate.commands.lint, undefined);
  assert.deepEqual(facts.gate.skipTests, ['e2e']);
  assert.deepEqual(facts.gate.timeouts, { fullCheck: 90 });
  assert.deepEqual(facts.env, { JAVA_HOME: '/opt/jdk' });
  assert.deepEqual(facts.settings, { autonomy: 'build-only', humanReviewAreas: ['src/security/**'], commitFormat: 'feat: {title}' });
  assert.deepEqual(parseProfileFacts(undefined).settings, { autonomy: 'full', humanReviewAreas: [] });
});

test('a blank coverageReport and blank testResults entries are not set in the profile facts', () => {
  for (const value of ['', '   ']) {
    const facts = parseProfileFacts(`---\ncommands:\n  fastTest: npm test\ncoverageReport: "${value}"\n---\n`);
    assert.equal(facts.gate.coverageReport, undefined, JSON.stringify(value));
  }
  const facts = parseProfileFacts('---\ncommands:\n  fastTest: npm test\ntestResults: ["", "   ", " target/reports "]\n---\n');
  assert.deepEqual(facts.gate.testResults, ['target/reports']);
});

test('the profile service reads profile.md of the folder of the repository', async (t) => {
  const workDir = await tempDir(t);
  const dir = join(workPaths(workDir).repoDir('team-b--lib'), 'knowledge');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'profile.md'), PROFILE);
  await approveProfileIn(dir);
  const service = new FileProfileService(workDir, (repository) => (repository === 'github:team-b/lib' ? 'team-b--lib' : 'other'));
  assert.equal((await service.settings('github:team-b/lib')).autonomy, 'build-only');
  assert.equal((await service.settings('github:team-a/lib')).autonomy, 'full');
});

test('toReport keeps conflicts, notRun and all findings', () => {
  const finding = { id: 'F1', severity: 'HIGH' as const, ruleId: 'R', quote: 'q', text: 't', fix: 'f' };
  const result: GateResult = { gate: 6, name: 'AI code review', status: 'FAILED', command: '', exitCode: 1, durationMs: 4, excerpt: '', reason: 'r', checks: [], conflicts: [{ path: 'a', part: 2 }], notRun: ['e2e'], scriptFindings: [finding], reviews: [{ id: 'x', origin: 'core', findings: [finding], dropped: 0, costUsd: 0 }] };
  const report = toReport(result);
  assert.equal(report.findings.length, 2);
  assert.deepEqual(report.conflicts, [{ path: 'a', part: 2 }]);
  assert.deepEqual(report.notRun, ['e2e']);
  assert.equal(report.exitCode, 1);
});

async function gateAdapter(t: Parameters<typeof tempDir>[0], agents: { run(input: UnitInput): Promise<UnitResult> }): Promise<{ adapter: GateAdapter; workDir: string }> {
  const workDir = await tempDir(t);
  const core = CoreConfigSchema.parse({ workDir });
  const folderOf = (repository: string): string => repository.split('/').at(-1) ?? repository;
  const adapter = new GateAdapter({
    workDir,
    config: core,
    exec: () => Promise.resolve({ exitCode: 0, stdout: '', stderr: '', timedOut: false }),
    coverage: [],
    agents,
    clock: fixedClock('2026-10-28T10:00:00Z'),
    profiles: new FileProfileService(workDir, folderOf),
    mask: (text) => text,
    reviewChecks: [],
    baseEnv: { PATH: process.env.PATH ?? '' },
    folderOf,
  });
  return { adapter, workDir };
}

test('Gate 1 of the adapter fails on the script checks without a review run', async (t) => {
  const units = new FakeUnits();
  const { adapter } = await gateAdapter(t, units);
  const reports = await adapter.run({ gate: 1, storyKey: KEY, storyKind: 'feature', round: 1, baseDir: await tempDir(t), repository: 'github:yourcompany/sample', spec: { index: '# Spec\n', parts: [] }, decisions: '', sections: ['API Endpoints'], vagueWords: ['fast'] });
  assert.equal(reports[0]?.gate, 1);
  assert.equal(reports[0].status, 'FAILED');
  assert.ok(reports[0].findings.length > 0);
  assert.equal(units.calls.of('run').length, 0);
});

test('the code gates run Gates 2 to 5 for the stage fix, and Gate 6 alone for the stage review', async (t) => {
  const reviews: string[] = [];
  const agents = {
    run(input: UnitInput): Promise<UnitResult> {
      reviews.push(input.promptId);
      return Promise.resolve({ ok: true, unitId: 'u', promptId: input.promptId, outputSchema: 'findings', runDir: '', result: { findings: [], summary: 's' }, costUsd: 0, repaired: false, runs: 1 });
    },
  };
  const { adapter, workDir } = await gateAdapter(t, agents);
  const checkout = join(workDir, 'checkout');
  await runGit(['init', '-b', 'main', checkout]);
  await writeFile(join(checkout, 'a.txt'), 'one\n');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'first'], { cwd: checkout });
  await runGit(['checkout', '-b', 'feature'], { cwd: checkout });
  await writeFile(join(checkout, 'b.txt'), 'two\n');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'second'], { cwd: checkout });
  const base = { gate: 'code' as const, storyKey: KEY, storyKind: 'feature' as const, partNumber: 1, round: 1, checkout, baseDir: workDir, baseRef: 'main', repository: 'github:yourcompany/sample', autonomy: 'build-only' as const, plan: { part: 1, touches: ['b.txt'], task: 't' }, others: [], specPart: 'spec', repoKnowledge: 'k' };
  const fix = await adapter.run({ ...base, stage: 'fix' });
  assert.deepEqual(fix.map((report) => report.gate), [2, 3, 4, 5]);
  const review = await adapter.run({ ...base, stage: 'review' });
  assert.deepEqual(review.map((report) => report.gate), [6]);
  assert.deepEqual(reviews, ['review-code-spec', 'review-code-standards']);
});

test('the unit service adds the hint of the Team Lead and the signal of the running unit', async () => {
  const state = new FakeStateStore();
  const record = buildRecord('ANALYZING');
  record.decisions.push({ time: '2026-10-28T10:00:00.000Z', unit: `${KEY}:fix-spec:1`, rule: 'ai', action: 'retry-with-hint', reason: 'r', hint: 'read first', applied: true });
  await state.save(record);
  const units = new FakeUnits();
  units.queue('fix-spec', {}, {});
  const running = new RunningUnits();
  const controller = running.begin({ id: `${KEY}:fix-spec:2`, storyKey: KEY, agent: true, needs: [] });
  const service = createUnitService(units, state, running);
  await service.run({ storyKey: KEY, promptId: 'fix-spec', round: 2, variables: { spec: 's', findings: 'f' }, baseDir: '/x' });
  await service.run({ storyKey: KEY, promptId: 'fix-spec', round: 1, variables: { spec: 's', findings: 'f', leadHint: 'mine' }, baseDir: '/x' });
  assert.equal(units.inputs[0]?.variables.leadHint, 'read first');
  assert.equal(units.inputs[0].signal, controller.signal);
  assert.equal(units.inputs[1]?.variables.leadHint, 'mine');
  assert.equal(running.stopStory(KEY, 9).length, 0);
  assert.deepEqual(running.stopStory(KEY), [`${KEY}:fix-spec:2`]);
  assert.equal(controller.signal.aborted, true);
  assert.equal(running.stop('nope'), false);
});

test('RunningUnits lists the units with their part and stops one part', () => {
  const running = new RunningUnits();
  running.begin({ id: 'a', storyKey: 'S', partNumber: 1, agent: true, needs: ['agent'], startedAt: 't' });
  running.begin({ id: 'b', storyKey: 'S', partNumber: 2, agent: false, needs: [] });
  assert.deepEqual(running.list().map((unit) => unit.id), ['a', 'b']);
  assert.deepEqual(running.stopStory('S', 2), ['b']);
  assert.deepEqual(running.stopAll(), ['a', 'b']);
});

test('prepareEngineConfig copies user.name to markdown.owner, keeps an owner, and refuses a keychain key on Windows', () => {
  const base = { ...CoreConfigSchema.parse({ user: { name: 'jdoe' } }) } as Config;
  assert.equal((prepareEngineConfig({ ...base, markdown: { dir: 'x' } }).markdown as { owner: string }).owner, 'jdoe');
  assert.equal((prepareEngineConfig({ ...base, markdown: { dir: 'x', owner: 'sam' } }).markdown as { owner: string }).owner, 'sam');
  assert.equal(prepareEngineConfig({ ...base, modules: { ...base.modules, tracker: 'jira' } }).markdown, undefined);
  assert.throws(() => prepareEngineConfig({ ...base, github: { tokenKeychain: 'x' } }, 'win32'), /keychain not supported on Windows/);
});

test('pickAdapters chooses by the config and fails without a tracker', () => {
  const tracker = new FakeIssueTracker({ starts: [] });
  const adapters: AdapterInstance[] = [
    { port: 'IssueTracker', id: 'markdown', adapter: tracker },
    { port: 'StateStore', id: 'markdown', adapter: new FakeStateStore() },
    { port: 'DocsStore', id: 'markdown', adapter: new FakeDocsStore() },
    { port: 'Notifier', id: 'b', adapter: { id: 'b', notify: () => Promise.resolve() } },
    { port: 'Notifier', id: 'a', adapter: { id: 'a', notify: () => Promise.resolve() } },
  ];
  const picked = pickAdapters(adapters, CoreConfigSchema.parse({ modules: { notifiers: ['a', 'b'] } }));
  assert.equal(picked.tracker, tracker);
  assert.deepEqual(picked.notifiers.map((notifier) => notifier.id), ['a', 'b']);
  assert.equal(picked.agent, undefined);
  assert.throws(() => pickAdapters([], CoreConfigSchema.parse({})), OrchError);
});

test('pickAdapters finds a coverage reader by its adapter ID and by the ID of its module', () => {
  const reader = (format: string): AdapterInstance['adapter'] => ({ format, read: () => Promise.resolve({ files: [] }) });
  const [one, two] = [reader('jacoco'), reader('other')];
  const adapters = [
    { port: 'IssueTracker', id: 'markdown', adapter: new FakeIssueTracker({ starts: [] }) },
    { port: 'StateStore', id: 'markdown', adapter: new FakeStateStore() },
    { port: 'DocsStore', id: 'markdown', adapter: new FakeDocsStore() },
    { port: 'CoverageReader', id: 'jacoco', adapter: one },
    { port: 'CoverageReader', id: 'other', adapter: two },
  ] as AdapterInstance[];
  const byModule = pickAdapters(adapters, CoreConfigSchema.parse({}));
  assert.deepEqual(byModule.coverage, [one, two], 'the default coverage-jacoco is a module ID');
  const byAdapter = pickAdapters(adapters, CoreConfigSchema.parse({ modules: { coverage: ['other', 'jacoco'] } }));
  assert.deepEqual(byAdapter.coverage, [two, one]);
});

test('the model credentials are the authEnv names of the blocks of the agent module', () => {
  assert.deepEqual(modelCredentials({ claudeCode: { authEnv: 'ANTHROPIC_API_KEY' }, markdown: { dir: 'x' }, mode: 'local' }, ['claudeCode']), ['ANTHROPIC_API_KEY']);
});

async function sources(t: Parameters<typeof tempDir>[0]): Promise<{ sources: RepoSources; names: RepoNames; host: FakeCodeHost; root: string }> {
  const root = await tempDir(t);
  const host = await FakeCodeHost.create({ dir: join(root, 'remote'), hostId: 'github' });
  const names = new RepoNames(join(root, 'work'), join(root, 'work', 'checkouts'));
  const found = new RepoSources({ codeHost: (id) => (id === 'github' ? host : undefined), names });
  return { sources: found, names, host, root };
}

test('the knowledge adapter finds the repository and maps the results of the real service', async (t) => {
  const { sources: found, host } = await sources(t);
  const repo = await found.knowledgeRepo('github:yourcompany/sample');
  const cloneUrl = (await host.repoInfo({ hostId: 'github', owner: 'yourcompany', name: 'sample' })).cloneUrl;
  assert.equal(repo.sourceUrl, cloneUrl);
  assert.equal(repo.remoteUrl, cloneUrl);
  assert.equal(repo.name, 'sample');
  const rig = await makeRig(t);
  const adapter = new KnowledgeAdapter(rig.service, found);
  const story = buildRecord('ANALYZING');
  const asked = await adapter.prepare('github:yourcompany/sample', story);
  assert.equal(asked.status, 'needs-approval');
  const questionId = approvalQuestionId((await readApprovals(knowledgeDirOf(rig.root, 'sample'))).pendingHash ?? '');
  const user = { id: 'u', name: 'u' };
  assert.equal((await adapter.answer('github:yourcompany/sample', story, { round: 1, answers: [{ questionId, text: 'approve' }] }, user)).status, 'approved');
  const ready = await adapter.prepare('github:yourcompany/sample', story);
  assert.equal(ready.status, 'ready');
  assert.ok(Object.keys(ready.versions).includes('profile.md'));
  await assert.rejects(() => adapter.prepare('other:o/r', story), /No code host is configured/);
});

test('TC-838 the source of the knowledge step and of a checkout is the clone URL of the code host, so a copy that is behind origin is never used', async (t) => {
  const { sources: found, names, host, root } = await sources(t);
  const repo = { hostId: 'github', owner: 'yourcompany', name: 'sample' };
  const info = await host.repoInfo(repo);
  const bare = host.bareRepoPath(repo);
  const stale = join(root, 'proj', 'sample');
  await runGit(['clone', bare, stale]);
  const other = join(root, 'other');
  await runGit(['clone', bare, other]);
  await writeFile(join(other, 'newer.txt'), 'newer\n');
  await runGit(['add', '-A'], { cwd: other });
  await runGit(['commit', '-m', 'newer'], { cwd: other });
  await runGit(['push', 'origin', 'main'], { cwd: other });
  const source = await found.knowledgeRepo('github:yourcompany/sample');
  assert.equal(source.sourceUrl, info.cloneUrl);
  assert.equal(source.remoteUrl, info.cloneUrl);
  const { dir } = await createCheckout({ workDir: join(root, 'work'), subTaskKey: 'TASK-0001-01', sourceUrl: source.sourceUrl, baseBranch: info.defaultBranch });
  assert.equal(await readFile(join(dir, 'newer.txt'), 'utf8'), 'newer\n');
  assert.equal(names.folderOf('github:yourcompany/sample'), 'sample');
});
