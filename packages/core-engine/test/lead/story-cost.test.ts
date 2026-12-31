import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { FakeDocsStore, FakeIssueTracker, FakeNotifier, FakeStateStore, buildStartRequest, fixedClock, tempDir } from '@railhand/core-testkit';
import { ActionExecutor } from '../../src/actions/executor.ts';
import type { GateReport, GateService, KnowledgeStep, UnitService } from '../../src/engine/services.ts';
import { AgentAdvisor } from '../../src/lead/advisor.ts';
import { BreakerBook } from '../../src/lead/breaker.ts';
import { CostLedger, trackCost } from '../../src/lead/cost-ledger.ts';
import { decideLead } from '../../src/lead/decide.ts';
import { leadStoryOf } from '../../src/lead/snapshot.ts';
import { leadToActions } from '../../src/lead/to-actions.ts';
import type { LeadRuntime } from '../../src/lead/runtime.ts';
import { Masker } from '../../src/log/mask.ts';
import { RunLog, readRunLog } from '../../src/log/run-log.ts';
import { KNOWN_VARIABLES } from '../../src/prompts/variables.ts';
import { workPaths } from '../../src/work/layout.ts';
import type { LocalModelProbe } from '../../src/local-model/probe.ts';
import { FakeFailures, FakeProfiles, FakeUnits } from '../actions/fakes.ts';
import { buildRecord } from '../builders.ts';
import { makeEngine } from '../engine/helpers.ts';
import { NOW, cfgOf, failureOf, ofType, snapOf, started, storyOf, unitOf } from './helpers.ts';

const KEY = 'TASK-0001';

/** An executor where knowledge, gates and the advisor use a tracked unit service, like the composition root builds it. */
async function setup(t: TestContext, config: Record<string, unknown> = {}, costReport = true) {
  const workDir = await tempDir(t);
  const paths = workPaths(workDir);
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  const masker = new Masker();
  const state = new FakeStateStore();
  await state.save(buildRecord('SPEC_DRAFTING', { repository: 'github:yourcompany/sample' }));
  const tracker = new FakeIssueTracker({ clock, starts: [] });
  await tracker.acceptStart(buildStartRequest({ key: KEY, owner: 'jdoe' }));
  const units = new FakeUnits();
  const costs = new CostLedger();
  const tracked: UnitService = trackCost(units, costs);
  const run = (promptId: string) => tracked.run({ storyKey: KEY, promptId, round: 1, variables: Object.fromEntries(KNOWN_VARIABLES.map((name) => [name, 'x'])), baseDir: paths.storyDir(KEY) });
  const flags = { failAfterRun: false };
  const knowledge: KnowledgeStep = {
    prepare: async () => {
      await run('analyze-repository');
      if (flags.failAfterRun) throw new Error('The code host was not reachable after the agent run');
      return { status: 'ready', versions: {} };
    },
    answer: () => Promise.resolve({ status: 'approved' }),
  };
  const gates: GateService = {
    run: async (): Promise<GateReport[]> => {
      await run('review-spec');
      await run('review-spec-2');
      return [{ gate: 1, status: 'PASSED', command: '', durationMs: 1, excerpt: '', reason: 'ok', findings: [] }];
    },
  };
  units.queue('analyze-repository', {}).queue('review-spec', { findings: [] }).queue('review-spec-2', { findings: [] });
  const cfg = cfgOf({ teamLead: { advisor: 'agent' }, ...config }, { costReport });
  const advisor = new AgentAdvisor(tracked, { maxLogLines: 50, baseDirOf: (key) => paths.storyDir(key) });
  const processLog = new RunLog(paths.processLog, { clock, masker });
  const lead: LeadRuntime = { cfg, advisor, processLog, mask: (text) => masker.mask(text), beginAdvice: () => ({ signal: new AbortController().signal, end: () => undefined }), stopRun: () => undefined, breakers: new BreakerBook(), recipients: [{ id: 'jdoe', name: 'jdoe' }], place: { mode: 'local', tracker: 'atlassian' } };
  const runLog = (key: string): RunLog => new RunLog(paths.runLog(key), { clock, masker });
  const executor = new ActionExecutor({ tracker, docs: new FakeDocsStore(), notifier: new FakeNotifier() }, { units, gates, knowledge, failures: new FakeFailures(), profiles: new FakeProfiles() }, state, runLog, clock, { workDir, lead, costs });
  const record = async () => {
    const found = await state.load(KEY);
    assert.ok(found);
    return found;
  };
  return { flags, executor, units, record, state, lead, paths, cfg, clock, tracker };
}

test('the agent runs of the knowledge step and of the gate reviews are added to the story cost', async (t) => {
  const h = await setup(t);
  await h.executor.execute([{ kind: 'prepare-knowledge', storyKey: KEY, repository: 'github:yourcompany/sample', round: 1 }]);
  assert.equal((await h.record()).costUsd, 0.5, 'the knowledge agent run');
  const spec = { index: '# Spec', parts: [], assumptions: [], questions: [] };
  await h.executor.execute([{ kind: 'run-gates', storyKey: KEY, gate: 1, round: 1, spec: { index: spec.index, parts: [] }, sections: [], vagueWords: [] }]);
  assert.equal((await h.record()).costUsd, 1.5, 'two review runs of Gate 1');
  const events = (await readRunLog(h.paths.runLog(KEY))).filter((event) => event.kind === 'cost');
  assert.deepEqual(events.map((event) => event.usd), [0.5, 1]);
});

test('the cost of a failed action is counted too, because the money is spent', async (t) => {
  const h = await setup(t);
  h.flags.failAfterRun = true;
  const report = await h.executor.execute([{ kind: 'prepare-knowledge', storyKey: KEY, repository: 'github:yourcompany/sample', round: 1 }]);
  assert.deepEqual(report.failedStories, [KEY]);
  assert.equal((await h.record()).costUsd, 0.5);
});

test('an advisor run is added to the story cost, and an advisor over the budget is not asked', async (t) => {
  const h = await setup(t, { limits: { maxStoryCostUsd: 3 }, agent: { maxCostUsd: 1 } });
  h.units.queue('lead-triage', { action: 'block', reason: 'unclear', report: 'Look at the agent log.' });
  const failure = failureOf({ kind: 'agent', outcome: 'stalled', state: 'SPEC_DRAFTING' });
  const tick = async () => {
    const story = leadStoryOf(await h.record(), { outcomes: [], pending: [], extraFailures: [failure], events: await readRunLog(h.paths.runLog(KEY)) });
    await h.executor.execute(leadToActions(decideLead(snapOf({ stories: [story] }), h.cfg, h.clock.now())));
  };
  await tick();
  const after = await h.record();
  assert.equal(after.costUsd, 0.5, 'the lead-triage run');
  assert.equal(h.units.calls.of('run').filter((call) => call.args[0] === 'lead-triage').length, 1);
  // A story with a cost near the limit: the advisor does not run, the story is blocked by LEAD-BUDGET.
  const rich = buildRecord('SPEC_DRAFTING', { key: 'TASK-0002', costUsd: 2.5 });
  await h.state.save(rich);
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0002', owner: 'jdoe' }));
  const second = failureOf({ storyKey: 'TASK-0002', unitId: 'TASK-0002:fix-spec:1', kind: 'agent', outcome: 'stalled', state: 'SPEC_DRAFTING' });
  const story = leadStoryOf(rich, { outcomes: [], pending: [], extraFailures: [second], events: [] });
  await h.executor.execute(leadToActions(decideLead(snapOf({ stories: [story] }), h.cfg, h.clock.now())));
  assert.equal(h.units.calls.of('run').filter((call) => call.args[0] === 'lead-triage').length, 1, 'no second advisor run');
  const blocked = await h.state.load('TASK-0002');
  assert.ok(blocked);
  assert.equal(blocked.state, 'BLOCKED');
  assert.equal(blocked.decisions.at(-1)?.rule, 'LEAD-BUDGET');
});

test('without costReport the advisor budget is NOT_VERIFIED, written once for the story', async (t) => {
  const h = await setup(t, {}, false);
  h.units.queue('lead-triage', { action: 'retry', reason: 'again', report: 'r' }, { action: 'retry', reason: 'again', report: 'r' });
  for (const round of [1, 2]) {
    const failure = failureOf({ unitId: `TASK-0001:fix-spec:${String(round)}`, kind: 'agent', message: `Different problem number ${'x'.repeat(round)}`, outcome: 'stalled', state: 'SPEC_DRAFTING' });
    const story = leadStoryOf(await h.record(), { outcomes: [], pending: [], extraFailures: [failure], events: await readRunLog(h.paths.runLog(KEY)) });
    await h.executor.execute(leadToActions(decideLead(snapOf({ stories: [story] }), h.cfg, h.clock.now())));
  }
  const notes = (await readRunLog(h.paths.runLog(KEY))).filter((event) => event.kind === 'budget-not-verified');
  assert.equal(notes.length, 1);
});

test('a second agent unit of a story waits when both caps do not fit, without a block', () => {
  const cfg = cfgOf({ limits: { maxParallelRuns: 5, maxParallelParts: 3 } });
  const story = storyOf({ costUsd: 35 });
  const ready = [1, 2, 3].map((number) => unitOf({ id: `TASK-0001-0${String(number)}:implement-part:1`, partNumber: number }));
  const one = decideLead(snapOf({ stories: [story], ready }), cfg, NOW);
  assert.deepEqual(started(one), [ready[0]?.id]);
  assert.deepEqual(ofType(one, 'block'), []);
  // One unit runs already: its cap counts, so no unit starts and the story is not blocked.
  const first = { id: 'TASK-0001-01:implement-part:1', storyKey: KEY, partNumber: 1, agent: true, needs: [] };
  const running = [first];
  const busy = decideLead(snapOf({ stories: [story], ready: ready.slice(1), running }), cfg, NOW);
  assert.deepEqual([started(busy), ofType(busy, 'block')], [[], []]);
  // A unit that costs nothing (no agent, or a local model) takes no part of the budget and is not held.
  const free = [unitOf({ id: 'TASK-0001-02:gates-fix:1', partNumber: 2, agent: false }), unitOf({ id: 'TASK-0001-03:implement-part:1', partNumber: 3, local: true })];
  assert.equal(started(decideLead(snapOf({ stories: [story], ready: free, running }), cfg, NOW)).length, 2);
  assert.equal(started(decideLead(snapOf({ stories: [story], ready: ready.slice(1), running: [{ ...first, local: true }] }), cfg, NOW)).length, 1);
});

test('TC-647 the advisor of a local team-lead role costs nothing, so it gets no cost check', async (t) => {
  const h = await setup(t, { limits: { maxStoryCostUsd: 0.01 }, agent: { maxCostUsd: 10 } });
  h.lead.cfg = { ...h.cfg, advisorLocal: true };
  h.units.queue('lead-triage', { action: 'retry', reason: 'again', report: 'r' });
  const failure = failureOf({ kind: 'agent', outcome: 'stalled', state: 'SPEC_DRAFTING' });
  const story = leadStoryOf(await h.record(), { outcomes: [], pending: [], extraFailures: [failure], events: [] });
  await h.executor.execute(leadToActions(decideLead(snapOf({ stories: [story] }), h.lead.cfg, h.clock.now())));
  assert.equal(h.units.calls.of('run').filter((call) => call.args[0] === 'lead-triage').length, 1, 'the advisor runs although one cloud run would be over the limit');
  assert.notEqual((await h.record()).state, 'BLOCKED');
});

test('TC-647 mixed mode: the Team Lead knows from localModel.roles if its advisor runs on the local server', async (t) => {
  for (const [roles, local] of [[['team-lead'], true], [['developer'], false]] as const) {
    const h = await makeEngine(t, { config: { localModel: { provider: 'splash', roles } } });
    h.options.localModel = {} as LocalModelProbe;
    const orch = await h.restart();
    assert.equal(orch.engine.lead.cfg.advisorLocal === true, local, roles.join());
  }
});
