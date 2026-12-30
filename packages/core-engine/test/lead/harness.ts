import type { TestContext } from 'node:test';
import type { LeadAdvisor, RunMode, StoryRecord } from '@railhand/core-api';
import { FakeAdvisor, buildStartRequest, FakeDocsStore, FakeIssueTracker, FakeNotifier, FakeStateStore, fixedClock, tempDir } from '@railhand/core-testkit';
import type { FixedClock } from '@railhand/core-testkit';
import { ActionExecutor } from '../../src/actions/executor.ts';
import { BreakerBook } from '../../src/lead/breaker.ts';
import { leadToActions } from '../../src/lead/to-actions.ts';
import type { LeadRuntime } from '../../src/lead/runtime.ts';
import { RunLog, readRunLog } from '../../src/log/run-log.ts';
import { Masker } from '../../src/log/mask.ts';
import { workPaths } from '../../src/work/layout.ts';
import type { WorkPaths } from '../../src/work/layout.ts';
import { FakeFailures, FakeGates, FakeKnowledge, FakeUnits } from '../actions/fakes.ts';
import { buildRecord } from '../builders.ts';
import { cfgOf } from './helpers.ts';
import type { LeadAction, LeadConfig } from '../../src/lead/types.ts';

/** The executor with a Team Lead runtime, a real work folder and fake ports. */
export interface LeadHarness {
  workDir: string;
  paths: WorkPaths;
  clock: FixedClock;
  cfg: LeadConfig;
  advisor: LeadAdvisor;
  fake: FakeAdvisor;
  state: FakeStateStore;
  tracker: FakeIssueTracker;
  notifier: FakeNotifier;
  breakers: BreakerBook;
  stopped: string[];
  executor: ActionExecutor;
  masker: Masker;
  /** Runs Team Lead actions through the executor. */
  run(actions: readonly LeadAction[]): Promise<void>;
  save(record: StoryRecord): Promise<void>;
  record(key?: string): Promise<StoryRecord>;
  log(key?: string): Promise<Record<string, unknown>[]>;
  processLog(): Promise<Record<string, unknown>[]>;
}

/** Options of `makeLeadHarness`. */
export interface LeadHarnessOptions {
  config?: Record<string, unknown>;
  advisor?: LeadAdvisor;
  /** The mode of the run. It changes the options of the block report. Default `local`. */
  mode?: RunMode;
  /** Registers an advisor run. Default: a signal that is never aborted. */
  beginAdvice?: LeadRuntime['beginAdvice'];
}

/** Makes the harness with one story record in the state `IMPLEMENTING` unless `record` is given. */
export async function makeLeadHarness(t: TestContext, record: StoryRecord = buildRecord('IMPLEMENTING'), options: LeadHarnessOptions = {}): Promise<LeadHarness> {
  const workDir = await tempDir(t);
  const paths = workPaths(workDir);
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  const masker = new Masker();
  const state = new FakeStateStore();
  await state.save(record);
  const tracker = new FakeIssueTracker({ clock, starts: [] });
  await tracker.acceptStart(buildStartRequest({ key: record.key, owner: record.owner }));
  const notifier = new FakeNotifier();
  const fake = new FakeAdvisor();
  const advisor = options.advisor ?? fake;
  const breakers = new BreakerBook();
  const stopped: string[] = [];
  const cfg = cfgOf(options.config ?? {});
  const processLog = new RunLog(paths.processLog, { clock, masker });
  const lead: LeadRuntime = { cfg, advisor, processLog, mask: (text) => masker.mask(text), beginAdvice: options.beginAdvice ?? (() => ({ signal: new AbortController().signal, end: () => undefined })), stopRun: (id) => stopped.push(id), breakers, recipients: [{ id: 'jdoe', name: 'jdoe' }], place: { mode: options.mode ?? 'local', tracker: 'atlassian' } };
  const runLog = (key: string): RunLog => new RunLog(paths.runLog(key), { clock, masker });
  const executor = new ActionExecutor({ tracker, docs: new FakeDocsStore(), notifier }, { units: new FakeUnits(), gates: new FakeGates(), knowledge: new FakeKnowledge(), failures: new FakeFailures() }, state, runLog, clock, { workDir, lead });
  return {
    workDir,
    paths,
    clock,
    cfg,
    advisor,
    fake,
    state,
    tracker,
    notifier,
    breakers,
    stopped,
    executor,
    masker,
    async run(actions) {
      const report = await executor.execute(leadToActions(actions));
      if (report.failedStories.length > 0) {
        const failed = (await readRunLog(paths.runLog(record.key))).filter((event) => event.kind === 'action-failed');
        throw new Error(`Lead action failed: ${JSON.stringify(failed)}`);
      }
    },
    save: (next) => state.save(next),
    async record(key = record.key) {
      const found = await state.load(key);
      if (found === undefined) throw new Error(`No record ${key}`);
      return found;
    },
    log: (key = record.key) => readRunLog(paths.runLog(key)),
    processLog: () => readRunLog(paths.processLog),
  };
}
