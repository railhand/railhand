import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertNever,
  SETTINGS_FORMAT,
  type AgentCapabilities,
  type AgentRunOutcome,
  type AgentUsage,
  type AgentRunInput,
  type AgentRunner,
  type AuthProvider,
  type BestPracticesProvider,
  type CodeHost,
  type ControlApi,
  type CoverageReader,
  type DocsStore,
  type IssueTracker,
  type LeadAdvisor,
  type LocalModelTarget,
  type ModuleContext,
  type ModuleInstance,
  type ModuleProvider,
  type Notifier,
  type PromptStore,
  type ProcessStatus,
  type RepoLocator,
  type SettingsChanges,
  type SettingsProvider,
  type SettingsView,
  type StateStore,
  type StoryState,
  type WebUi,
} from '../src/index.ts';

// The record types below list every method of a port. A missing or an extra key is a compile error.
// They are exported only so that they count as used.
export const issueTracker: Record<keyof IssueTracker, true> = {
  findStarts: true,
  acceptStart: true,
  listChanged: true,
  readIssue: true,
  readSignals: true,
  setStatus: true,
  postMessage: true,
  postQuestions: true,
  readAnswers: true,
  upsertSubTask: true,
  closeSubTask: true,
  setBlockedBy: true,
  attach: true,
  findUserByEmail: true,
  currentUser: true,
  clearRequest: true,
};
export const stateStore: Record<keyof StateStore, true> = { load: true, save: true, listActive: true };
export const docsStore: Record<keyof DocsStore, true> = { publishSpec: true, readReview: true, startNewReview: true };
export const codeHost: Record<keyof CodeHost, true> = {
  hostId: true,
  repoInfo: true,
  gitAuthEnv: true,
  findPullRequest: true,
  openDraftPullRequest: true,
  updatePullRequest: true,
  markReady: true,
  requestReviewers: true,
  requestBotReview: true,
  latestBotReview: true,
  listReviews: true,
  readPullRequest: true,
  listChecks: true,
  readCheckLog: true,
  listReviewThreads: true,
  replyToThread: true,
  resolveThread: true,
  createReview: true,
  addLabels: true,
  searchCode: true,
  parsePullRequestUrl: true,
  parseRepositoryUrl: true,
};
export const repoLocator: Record<keyof RepoLocator, true> = { locate: true, readFile: true };
export const agentRunner: Record<keyof AgentRunner, true> = { capabilities: true, version: true, run: true };
export const notifier: Record<keyof Notifier, true> = { id: true, notify: true };
export const webUi: Record<keyof WebUi, true> = { start: true, stop: true };
export const authProvider: Record<keyof AuthProvider, true> = { id: true, kind: true, begin: true, complete: true };
export const promptStore: Record<keyof PromptStore, true> = { get: true, role: true, skill: true };
export const bestPractices: Record<keyof BestPracticesProvider, true> = { id: true, writable: true, list: true, read: true, readWithoutOverrides: true, write: true };
export const coverageReader: Record<keyof CoverageReader, true> = { format: true, read: true };
export const leadAdvisor: Record<keyof LeadAdvisor, true> = { id: true, advise: true };
export const controlApi: Record<keyof ControlApi, true> = {
  listStories: true,
  queue: true,
  listFailures: true,
  getFailure: true,
  status: true,
  addIssue: true,
  act: true,
  setKillSwitch: true,
  currentTrackerUser: true,
  settings: true,
};
export const moduleContext: Record<keyof ModuleContext, true> = {
  mode: true,
  logger: true,
  http: true,
  secrets: true,
  clock: true,
  mask: true,
  error: true,
  isOrchError: true,
  fs: true,
  records: true,
  exec: true,
  paths: true,
  dataDir: true,
  localModel: true,
  bestPracticesPackDir: true,
};
export const moduleProvider: Record<keyof ModuleProvider<unknown>, true> = { id: true, configSchema: true, create: true, check: true };

/** Returns the label of a story state. A switch without one case does not compile. */
function label(state: StoryState): string {
  switch (state) {
    case 'ANALYZING':
    case 'NEEDS_REFINEMENT':
    case 'SPEC_DRAFTING':
    case 'SPEC_REVIEW':
    case 'PLANNING':
    case 'IMPLEMENTING':
    case 'HUMAN_REVIEW':
    case 'REVIEWING':
    case 'REVIEWED':
    case 'BLOCKED':
    case 'CANCELLED':
      return state.toLowerCase();
    case 'DONE':
      return 'done';
    default:
      return assertNever(state);
  }
}

/**
 * A check with one handled state only. The rule `switch-exhaustiveness-check` forbids a switch with a missing
 * case, so this check uses `if`: the other states stay in `state`, and `assertNever` does not compile.
 */
function incomplete(state: StoryState): string {
  if (state === 'DONE') return 'done';
  // @ts-expect-error the states other than DONE are not handled, so state is not never here
  return assertNever(state);
}

test('TC-109 the port and context types compile and a switch over StoryState needs every case', () => {
  assert.equal(label('DONE'), 'done');
  assert.equal(label('BLOCKED'), 'blocked');
  assert.equal(incomplete('DONE'), 'done');
  assert.throws(() => incomplete('BLOCKED'), /Unexpected value: BLOCKED/);
});

const noChanges: SettingsChanges = { changes: [], messages: [] };
const view: SettingsView = { format: 1, sectionId: 'demo.section', elements: [], messages: [] };

/** A provider with every member. */
export const fullProvider: SettingsProvider = {
  id: 'demo.section',
  title: 'Demo',
  description: 'A demo section',
  configPaths: ['demo.*'],
  actions: [{ id: 'load', label: 'Load', effect: { kind: 'reads-external', label: 'Reads Demo' }, discardsDraft: false }],
  changesEffect: { kind: 'none' },
  open: () => Promise.resolve(view),
  run: () => Promise.resolve(view),
  changes: () => Promise.resolve(noChanges),
};

// @ts-expect-error a provider without the member changes does not compile
export const providerWithoutChanges: SettingsProvider = {
  id: 'demo.section',
  title: 'Demo',
  configPaths: [],
  actions: [],
  changesEffect: { kind: 'none' },
  open: () => Promise.resolve(view),
  run: () => Promise.resolve(view),
};

/** A module instance and a status in the form of the contract before M5.1 still compile. */
export const plainInstance: ModuleInstance = { adapters: [] };
export const instanceWithSettings: ModuleInstance = { adapters: [], settings: [fullProvider] };
export const plainStatus: ProcessStatus = {
  startedAt: '2026-10-28T10:00:00Z',
  uptimeSeconds: 1,
  killSwitch: false,
  breakers: [],
  moduleChecks: [],
  lastPolls: [],
};
export const setupStatus: ProcessStatus = { ...plainStatus, setupMode: true };

/** A control API without `settings` compiles. */
export const plainControl: ControlApi = {
  listStories: () => Promise.resolve([]),
  queue: () => Promise.resolve([]),
  listFailures: () => Promise.resolve([]),
  getFailure: () => Promise.resolve(undefined),
  status: () => Promise.resolve(plainStatus),
  addIssue: () => Promise.resolve({ message: 'x' }),
  act: () => Promise.resolve(),
  setKillSwitch: () => Promise.resolve(),
  currentTrackerUser: () => Promise.resolve(undefined),
};

test('TC-113 the settings types compile, the new fields are optional and the format is 1', () => {
  assert.equal(SETTINGS_FORMAT, 1);
  assert.equal(plainInstance.settings, undefined);
  assert.equal(plainControl.settings, undefined);
  assert.equal(plainStatus.setupMode, undefined);
  assert.equal(fullProvider.id, 'demo.section');
});

/** Capabilities, a run input and a context in the form of the contract before M7 still compile. */
export const plainCapabilities: AgentCapabilities = { webSearch: false, model: true, skills: false, costReport: true };
export const localCapabilities: AgentCapabilities = { ...plainCapabilities, localModelApis: ['openai-completions'] };
export const plainInput: Omit<AgentRunInput, 'localModel'> = {
  unit: { id: 'TASK-1:implement:1', promptId: 'implement', round: 1 },
  runDir: '/tmp/run',
  cwd: '/tmp/run',
  promptFile: '/tmp/run/prompt.md',
  toolProfile: 'read-only',
  maxTurns: 1,
  maxCostUsd: 1,
  timeoutMs: 1000,
  stallMs: 1000,
  env: {},
  onOutput: () => undefined,
};
export const inputWithoutTarget: AgentRunInput = plainInput;
export const target: LocalModelTarget = {
  provider: 'splash',
  baseUrl: 'http://127.0.0.1:8000',
  contextWindow: 32768,
  maxOutputTokens: 4096,
  inputModalities: ['text'],
  laterSystem: true,
};
export const inputWithTarget: AgentRunInput = { ...plainInput, model: 'demo', localModel: target };
export const contextWithoutLocalModel = (ctx: Omit<ModuleContext, 'localModel'>): ModuleContext => ctx;
// @ts-expect-error a target without baseUrl does not compile
export const targetWithoutUrl: LocalModelTarget = { provider: 'splash', contextWindow: 1, maxOutputTokens: 1, inputModalities: [], laterSystem: false };

test('TC-114 the local model fields are optional and a target keeps its fields', () => {
  assert.equal(inputWithoutTarget.localModel, undefined);
  assert.equal(plainCapabilities.localModelApis, undefined);
  assert.deepEqual(localCapabilities.localModelApis, ['openai-completions']);
  assert.equal(inputWithTarget.localModel?.baseUrl, 'http://127.0.0.1:8000');
  assert.equal(typeof contextWithoutLocalModel, 'function');
});

/** An outcome in the form of the contract before the token counter still compiles, and `usage` has two required and two optional numbers. */
export const outcomeWithoutUsage: AgentRunOutcome = { status: 'completed', logFile: '/tmp/run/agent.log' };
export const smallUsage: AgentUsage = { inputTokens: 10, outputTokens: 2 };
export const fullUsage: AgentUsage = { inputTokens: 10, outputTokens: 2, cacheReadTokens: 5, cacheWriteTokens: 1 };
export const outcomeWithUsage: AgentRunOutcome = { ...outcomeWithoutUsage, usage: fullUsage };
// @ts-expect-error a usage without outputTokens does not compile
export const usageWithoutOutput: AgentUsage = { inputTokens: 10 };
// @ts-expect-error an optional field does not accept an explicit undefined (exactOptionalPropertyTypes)
export const usageWithUndefined: AgentUsage = { inputTokens: 10, outputTokens: 2, cacheReadTokens: undefined };

test('TC-115 the usage of an outcome is optional and keeps its numbers', () => {
  assert.equal(outcomeWithoutUsage.usage, undefined);
  assert.equal('usage' in outcomeWithoutUsage, false);
  assert.deepEqual(smallUsage, { inputTokens: 10, outputTokens: 2 });
  assert.equal(outcomeWithUsage.usage?.cacheWriteTokens, 1);
  assert.equal(typeof usageWithoutOutput, 'object');
  assert.equal(typeof usageWithUndefined, 'object');
});

/** A provider that cannot write says so before a write, so the engine starts no agent run for it (AC-1402.4). */
export const readOnlyProvider: BestPracticesProvider = {
  id: 'library',
  writable: false,
  list: () => Promise.resolve([]),
  read: () => Promise.resolve(undefined),
  write: () => Promise.reject(new Error('read only')),
};

test('TC-109 a best-practices provider can say that it cannot write', () => {
  assert.equal(readOnlyProvider.writable, false);
});
