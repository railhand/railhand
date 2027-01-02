import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { Question, RepoLocator, StartRequest, StoryRecord } from '@railhand/core-api';
import { FakeCodeHost, FakeDocsStore, FakeIssueTracker, FakeNotifier, FakeStateStore, buildStartRequest, fixedClock, tempDir } from '@railhand/core-testkit';
import type { FixedClock } from '@railhand/core-testkit';
import { ActionExecutor } from '../../src/actions/executor.ts';
import type { ExecutionReport } from '../../src/actions/executor.ts';
import type { ExecutorPorts } from '../../src/actions/context.ts';
import type { ExecutorServices } from '../../src/engine/services.ts';
import { highestRounds, pendingOutcomes, readOutcomes } from '../../src/actions/outcomes.ts';
import { hostOfUrl } from '../../src/actions/review-url.ts';
import type { StoryRepositories } from '../../src/repos/story-repositories.ts';
import { readSpec } from '../../src/actions/spec-files.ts';
import { Masker } from '../../src/log/mask.ts';
import { RunLog, readRunLog } from '../../src/log/run-log.ts';
import { repositoryNormalizer, repositoryResolver } from '../../src/engine/repo-resolve.ts';
import { workPaths } from '../../src/work/layout.ts';
import type { WorkPaths } from '../../src/work/layout.ts';
import type { Action } from '../../src/workflow/actions.ts';
import { decide, decideStart } from '../../src/workflow/decide.ts';
import { openRound } from '../../src/workflow/ids.ts';
import type { HostFacts } from '../../src/workflow/part-types.ts';
import type { Observation, WorkflowConfig } from '../../src/workflow/types.ts';
import { buildCfg, GITHUB_HOST } from '../builders.ts';
import { observeParts } from './observe-parts.ts';
import { FakeFailures, FakeGates, FakeKnowledge, FakeProfiles, FakeUnits } from './fakes.ts';

/** The T-06 parts together: fake ports, fake services, a real work folder and the real executor. */
export interface Harness {
  workDir: string;
  paths: WorkPaths;
  clock: FixedClock;
  cfg: WorkflowConfig;
  tracker: FakeIssueTracker;
  docs: FakeDocsStore;
  state: FakeStateStore;
  notifier: FakeNotifier;
  units: FakeUnits;
  gates: FakeGates;
  knowledge: FakeKnowledge;
  failures: FakeFailures;
  /** The masker of the run log and of the texts that the executor sends out. A test registers a secret here. */
  masker: Masker;
  executor: ActionExecutor;
  /** The fake code host, when the option `codeHost` is set. */
  codeHost: FakeCodeHost | undefined;
  /** The runs that `stop-runs` asked to stop, as `<key>:<part or story>`. */
  stopped: string[];
  profiles: FakeProfiles;
  /** The lines of a dry run. */
  out: string[];
  /** Reads, decides and executes one tick of one story. Returns what `decide` gave and what the executor did. */
  tick(key: string): Promise<{ actions: Action[]; report: ExecutionReport }>;
  /** Handles one start request like a tick does. */
  start(request: StartRequest): Promise<{ actions: Action[]; report: ExecutionReport }>;
  record(key: string): Promise<StoryRecord>;
  /** The events of the run log of a story. */
  log(key: string): Promise<Record<string, unknown>[]>;
}

/** Options of `makeHarness`. */
export interface HarnessOptions {
  config?: Record<string, unknown>;
  dryRun?: boolean;
  starts?: StartRequest[];
  locator?: RepoLocator;
  /** The repositories that a story declares (AC-808.8). Default: none. */
  storyRepositories?: StoryRepositories;
  maxAttachmentBytes?: number;
  /** Makes a fake code host with the host ID `github` and a bare repository `yourcompany/sample`. */
  codeHost?: boolean;
  /** The settings of the code host that the rules read. Default: no bot review, no reviewers. */
  hostFacts?: HostFacts;
  /** `current` reads the current knowledge files, as in the mode `github-actions` (AC-508.2). Default `pinned`. */
  knowledgeMode?: 'pinned' | 'current';
  /** The folder of the checkouts (AC-803.7). Default: `<workDir>/checkouts`. */
  checkoutsDir?: string;
  /** True makes `create-checkout` post the folder to the tracker (AC-803.8). Default: true when `checkoutsDir` is set. */
  announceCheckouts?: boolean;
  /** `repositories.catalog` for the repository of a start request (AC-814.2). */
  catalog?: Record<string, string>;
  /** The signal of a running unit by its ID, as the orchestrator gives it. Default: none. */
  signalOf?: (unitId: string) => AbortSignal | undefined;
  /** A key in this map replaces `Issue.url` of `FakeIssueTracker.readIssue`. It is read at call time, so a test can add a URL later. */
  trackerUrls?: Record<string, string>;
  /** The module IDs of the configured code hosts, as the composition root gives them. */
  codeHostModules?: string[];
}

async function readOptional(file: string): Promise<string> {
  return readFile(file, 'utf8').catch(() => '');
}

async function questionsOf(paths: WorkPaths, key: string, kind: string, n: number): Promise<Question[] | undefined> {
  const text = await readOptional(join(paths.storyDir(key), 'rounds', `${kind}-${String(n)}.json`));
  return text === '' ? undefined : (JSON.parse(text) as { questions: Question[] }).questions;
}

interface ExecutorParts {
  options: HarnessOptions;
  workDir: string;
  stopped: string[];
  codeHost: FakeCodeHost | undefined;
  ports: Pick<ExecutorPorts, 'tracker' | 'docs' | 'notifier'>;
  services: ExecutorServices;
  state: FakeStateStore;
  runLog: (key: string) => RunLog;
  masker: Masker;
  clock: FixedClock;
  out: string[];
}

function makeExecutor(parts: ExecutorParts): ActionExecutor {
  const { options, codeHost, stopped } = parts;
  const ports: ExecutorPorts = { ...parts.ports, ...(options.locator === undefined ? {} : { locator: options.locator }), ...(options.storyRepositories === undefined ? {} : { storyRepositories: options.storyRepositories }), ...(codeHost === undefined ? {} : { codeHost: (id: string) => (id === codeHost.hostId ? codeHost : undefined), codeHostOfUrl: (url: string) => hostOfUrl([codeHost], url) }) };
  return new ActionExecutor(ports, parts.services, parts.state, parts.runLog, parts.clock, {
    workDir: parts.workDir,
    mask: (text, keepEmails) => parts.masker.mask(text, keepEmails),
    dryRun: options.dryRun === true,
    out: (line) => parts.out.push(line),
    resolveRepository: repositoryResolver(options.catalog ?? {}, codeHost === undefined ? [] : [codeHost]),
    ...(options.checkoutsDir === undefined ? {} : { checkoutsDir: options.checkoutsDir }),
    ...((options.announceCheckouts ?? options.checkoutsDir !== undefined) ? { announceCheckouts: true } : {}),
    gitUser: { name: 'railhand', email: 'railhand@yourcompany.example' },
    ...(options.knowledgeMode === undefined ? {} : { knowledgeMode: options.knowledgeMode }),
    ...(options.signalOf === undefined ? {} : { signalOf: options.signalOf }),
    ...(options.codeHostModules === undefined ? {} : { codeHostModules: options.codeHostModules }),
    stopRuns: (key, part) => {
      stopped.push(`${key}:${part === undefined ? 'story' : String(part)}`);
      return Promise.resolve();
    },
    ...(options.maxAttachmentBytes === undefined ? {} : { maxAttachmentBytes: options.maxAttachmentBytes }),
  });
}

/** Makes `readIssue` give the URL of the map for a key that is in it. */
function overrideUrls(tracker: FakeIssueTracker, urls: Record<string, string>): void {
  const read = tracker.readIssue.bind(tracker);
  tracker.readIssue = (key: string) =>
    read(key).then((issue) => {
      const url = urls[key];
      return url === undefined ? issue : { ...issue, url };
    });
}

/** Makes a harness. The `observe` of this file is a small test version of the `observe` of T-11. */
export async function makeHarness(t: TestContext, options: HarnessOptions = {}): Promise<Harness> {
  const workDir = await tempDir(t);
  const paths = workPaths(workDir);
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  const tracker = new FakeIssueTracker({ clock, starts: options.starts ?? [] });
  if (options.trackerUrls !== undefined) overrideUrls(tracker, options.trackerUrls);
  const docs = new FakeDocsStore();
  const state = new FakeStateStore();
  const notifier = new FakeNotifier();
  const [units, gates, knowledge, failures, profiles] = [new FakeUnits(), new FakeGates(), new FakeKnowledge(), new FakeFailures(), new FakeProfiles()];
  const out: string[] = [];
  const masker = new Masker();
  const runLog = (key: string): RunLog => new RunLog(paths.runLog(key), { clock, masker });
  const codeHost = options.codeHost === true ? await FakeCodeHost.create({ dir: join(workDir, 'remote'), hostId: 'github', clock }) : undefined;
  const cfg = buildCfg(options.config, repositoryNormalizer(options.catalog ?? {}, [codeHost ?? GITHUB_HOST]));
  const stopped: string[] = [];
  const executor = makeExecutor({ options, workDir, stopped, codeHost, ports: { tracker, docs, notifier }, services: { units, gates, knowledge, failures, profiles }, state, runLog, masker, clock, out });

  const observe = async (record: StoryRecord): Promise<Observation> => {
    const storyDir = paths.storyDir(record.key);
    const all = await readOutcomes(storyDir);
    const issue = await tracker.readIssue(record.key);
    const round = openRound(record);
    const answers = round === undefined ? undefined : await tracker.readAnswers(record.key, round.number);
    const roundQuestions = round === undefined ? undefined : await questionsOf(paths, record.key, round.kind, round.number);
    const spec = await readSpec(storyDir);
    return {
      outcomes: pendingOutcomes(all, record),
      rounds: highestRounds(all),
      signals: await tracker.readSignals(record.key, record.expected),
      issue: { text: issue.text, isFinal: issue.isFinal, type: issue.type, ...(issue.reporter === undefined ? {} : { reporter: issue.reporter }), ...(issue.assignee === undefined ? {} : { assignee: issue.assignee }) },
      ...(answers === undefined ? {} : { answers }),
      ...(roundQuestions === undefined ? {} : { roundQuestions }),
      ...(record.state === 'SPEC_REVIEW' ? { review: await docs.readReview(record.key) } : {}),
      decisionsText: await readOptional(join(storyDir, 'decisions.md')),
      ...(spec === undefined ? {} : { spec }),
      ...(record.parts.length === 0 ? {} : { parts: await observeParts({ paths, tracker, host: codeHost, hostFacts: options.hostFacts ?? { botReviewer: 'none', reviewers: [], reviewerTeams: [] } }, record) }),
    };
  };

  return {
    workDir,
    paths,
    clock,
    cfg,
    tracker,
    docs,
    state,
    notifier,
    units,
    gates,
    knowledge,
    failures,
    masker,
    executor,
    codeHost,
    stopped,
    profiles,
    out,
    async tick(key) {
      const record = await state.load(key);
      if (record === undefined) throw new Error(`No record for ${key}`);
      const actions = decide(record, await observe(record), cfg, clock.now());
      return { actions, report: await executor.execute(actions) };
    },
    async start(request) {
      const existing = request.key === undefined ? undefined : await state.load(request.key);
      const issue = request.key === undefined ? undefined : await tracker.readIssue(request.key).catch(() => undefined);
      const actions = decideStart({ request, ...(existing === undefined ? {} : { existing }), ...(issue === undefined ? {} : { issue }) });
      return { actions, report: await executor.execute(actions) };
    },
    async record(key) {
      const record = await state.load(key);
      if (record === undefined) throw new Error(`No record for ${key}`);
      return record;
    },
    log: (key) => readRunLog(paths.runLog(key)),
  };
}

/** A start request of a feature story for the target repository of the tests. */
export function featureStart(overrides: Partial<StartRequest> = {}): StartRequest {
  return buildStartRequest({ repository: 'github:yourcompany/sample', ...overrides });
}
