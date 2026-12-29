import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Question, RequirementsReview, Spec, StoryRecord } from '@railhand/core-api';
import { buildPartRecord, buildStoryRecord } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../src/config/core-schema.ts';
import { repositoryNormalizer } from '../src/engine/repo-resolve.ts';
import type { RepositoryHost } from '../src/engine/repo-resolve.ts';
import type { GateReport, StepFailure } from '../src/engine/services.ts';
import type { GatesDone, KnowledgeDone, Observation, Outcome, StepFailed, UnitDone, WorkflowConfig } from '../src/workflow/types.ts';
import { workflowConfig } from '../src/workflow/types.ts';

export { buildPartRecord };

/** The key of the story in the tests. */
export const KEY = 'TASK-0001';

/** A code host of the tests that reads no URL. With its ID, `github:owner/name` names a configured code host (AC-814.2). `buildCfg` also knows `public`. */
export const GITHUB_HOST: RepositoryHost = { hostId: 'github', parseRepositoryUrl: () => undefined };

/** The workflow settings with the defaults of the core config. */
export function buildCfg(patch: Record<string, unknown> = {}, resolveRepository?: (value: string) => string | undefined): WorkflowConfig {
  const core = CoreConfigSchema.parse({ user: { name: 'jdoe' }, ...patch });
  return workflowConfig(
    core,
    (url) => url.startsWith('https://github.yourcompany.example/'),
    resolveRepository ?? repositoryNormalizer(core.repositories.catalog, [GITHUB_HOST, { ...GITHUB_HOST, hostId: 'public' }]),
  );
}

/** A story record in a state. The story has no parts and no old marker. */
export function buildRecord(state: StoryRecord['state'], overrides: Partial<StoryRecord> = {}): StoryRecord {
  return buildStoryRecord({
    key: KEY,
    state,
    repository: 'github:yourcompany/sample',
    parts: [],
    due: [],
    history: [{ time: '2026-10-26T09:00:00.000Z', to: state, reason: 'test' }],
    handled: { commentIds: [], fileHashes: {} },
    knowledgeVersions: {},
    counters: { refinementRounds: 0, specFixRounds: 0, adviceCalls: 0, restarts: {}, transientRetries: {} },
    ...overrides,
  });
}

/** A record whose knowledge step is done. */
export function readyRecord(state: StoryRecord['state'], overrides: Partial<StoryRecord> = {}): StoryRecord {
  const base = buildRecord(state, overrides);
  base.handled.commentIds.push(`railhand:${KEY}:knowledge-ready`);
  return base;
}

/** An observation with no outcome and no signal. */
export function buildObs(patch: Partial<Observation> = {}): Observation {
  return {
    outcomes: [],
    rounds: {},
    signals: [],
    issue: {
      text: 'Add a health endpoint.',
      isFinal: false,
      type: 'Story',
      reporter: { id: 'rep', name: 'Rita Reporter' },
      assignee: { id: 'asg', name: 'Sam Assignee' },
    },
    decisionsText: '',
    ...patch,
  };
}

let seq = 0;

function base(promptId: string, round: number, step: Outcome['step'], id?: string) {
  seq += 1;
  return { id: id ?? `${KEY}:${promptId}:${String(round)}`, seq, promptId, round, finishedAt: '2026-10-28T10:00:00.000Z', step };
}

/** A unit that gave a result. */
export function unitDone(promptId: string, result: unknown, round = 1): UnitDone {
  return { ...base(promptId, round, 'unit'), step: 'unit', ok: true, result, runDir: join(tmpdir(), 'run'), costUsd: 0.5 };
}

/** A unit or gate or knowledge step that failed. */
export function stepFailed(promptId: string, round = 1, step: StepFailed['step'] = 'unit'): StepFailed {
  const failure: StepFailure = { storyKey: KEY, unitId: `${KEY}:${promptId}:${String(round)}`, step: promptId, state: 'ANALYZING', kind: 'agent', message: 'The agent stalled', time: '2026-10-28T10:00:00.000Z' };
  return { ...base(promptId, round, step), step, ok: false, failure };
}

/** A gate run with the given reports. */
export function gatesDone(reports: GateReport[], round = 1): GatesDone {
  return { ...base('gate-1', round, 'gates', `${KEY}:gate-1:${String(round)}`), step: 'gates', ok: true, results: reports };
}

/** A report of Gate 1. */
export function gate1(status: GateReport['status'], findings: GateReport['findings'] = []): GateReport {
  return { gate: 1, status, command: '', durationMs: 5, excerpt: '', reason: status === 'PASSED' ? 'ok' : 'findings', findings };
}

/** A knowledge step. */
export function knowledgeDone(result: KnowledgeDone['result'], round = 1): KnowledgeDone {
  return { ...base('knowledge', round, 'knowledge', `${KEY}:knowledge:${String(round)}`), step: 'knowledge', ok: true, result };
}

/** One question. */
export function question(id: string, title = `Question ${id}`): Question {
  return { id, title, context: 'Context', options: ['yes', 'no'], recommended: 'yes' };
}

/** The result of `analyze-requirements`. */
export function review(patch: Partial<RequirementsReview> = {}): RequirementsReview {
  return {
    kind: 'feature',
    relatedRepositories: [],
    targetRepository: 'github:yourcompany/sample',
    requirements: [{ id: 'REQ-001', text: 'Health endpoint', acceptanceCriteria: ['AC-001.1'] }],
    dorChecks: [{ id: 'goal', passed: true, note: '' }],
    questions: [],
    glossaryConflicts: [],
    ...patch,
  };
}

/** A spec with two parts. */
export function buildSpec(patch: Partial<Spec> = {}): Spec {
  return {
    index: '# Spec\n',
    parts: [
      { number: 1, title: 'Add endpoint', slug: 'add-endpoint', delivers: 'The endpoint', content: '# Part 1\nDelivers: endpoint\n', requirementIds: ['REQ-001'], acceptanceCriteriaIds: ['AC-001.1'], testCaseIds: ['TC-001'], dependsOn: [] },
      { number: 2, title: 'Add docs', slug: 'add-docs', delivers: 'The docs', content: '# Part 2\nDelivers: docs\n', requirementIds: ['REQ-002'], acceptanceCriteriaIds: ['AC-002.1'], testCaseIds: ['TC-002'], dependsOn: [1] },
    ],
    assumptions: [],
    questions: [],
    ...patch,
  };
}
