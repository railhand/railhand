import { join } from 'node:path';
import type { ErrorKind, OutputSchemaId } from '@railhand/core-api';
import { CallLog } from '@railhand/core-testkit';
import type { CodeGateRequest, InstallRequest, FailureSink, GateReport, GateRequest, GateService, ProfileService, RepoSettings, SpecGateRequest, KnowledgeAnswer, KnowledgeCallOptions, KnowledgeResult, KnowledgeStep, StepFailure, UnitService } from '../../src/engine/services.ts';
import { packVariableProblems } from './pack-variables.ts';
import { formatUnitId } from '../../src/runs/unit-id.ts';
import type { UnitFailure, UnitInput, UnitResult } from '../../src/runs/types.ts';
import { OrchError } from '@railhand/core-api';
import type { RoundAnswers, StoryRecord, TrackerUser } from '@railhand/core-api';

/** One scripted result of the fake unit service. A function gets the input and returns the result. */
export type UnitScript = unknown;

const SCHEMAS: Record<string, OutputSchemaId> = { 'analyze-requirements': 'requirements-review', 'write-spec': 'spec', 'fix-spec': 'spec' };

/** A unit service with a queue of results for each prompt ID. A missing script fails the test with a clear message. */
export class FakeUnits implements UnitService {
  readonly calls = new CallLog();
  readonly inputs: UnitInput[] = [];
  readonly #queues = new Map<string, UnitScript[]>();
  readonly #failures = new Map<string, number>();
  readonly #failureKinds = new Map<string, ErrorKind>();

  /** Adds the result of the next run of a prompt. */
  queue(promptId: string, ...results: UnitScript[]): this {
    this.#queues.set(promptId, [...(this.#queues.get(promptId) ?? []), ...results]);
    return this;
  }

  /** Makes the next runs of a prompt fail with an error of the given kind (default `agent`). */
  failNext(promptId: string, count = 1, kind: ErrorKind = 'agent'): this {
    this.#failures.set(promptId, count);
    this.#failureKinds.set(promptId, kind);
    return this;
  }

  run(input: UnitInput): Promise<UnitResult> {
    this.calls.record('run', input.promptId);
    this.inputs.push(input);
    const mismatch = packVariableProblems(input.promptId, input.variables);
    if (mismatch.length > 0) return Promise.reject(new Error(mismatch.join('\n')));
    const unitId = formatUnitId(input);
    const failing = this.#failures.get(input.promptId) ?? 0;
    if (failing > 0) {
      this.#failures.set(input.promptId, failing - 1);
      const failure: UnitFailure = { ok: false, unitId, promptId: input.promptId, runDir: join(input.baseDir, 'run'), error: new OrchError(this.#failureKinds.get(input.promptId) ?? 'agent', 'The agent stalled', { system: 'agent' }), outcome: 'stalled', costUsd: 0.1, runs: 1 };
      return Promise.resolve(failure);
    }
    const script = this.#queues.get(input.promptId)?.shift();
    if (script === undefined) return Promise.reject(new Error(`No scripted result for ${input.promptId}`));
    const result = typeof script === 'function' ? (script as (i: UnitInput) => unknown)(input) : script;
    return Promise.resolve({ ok: true, unitId, promptId: input.promptId, outputSchema: SCHEMAS[input.promptId] ?? 'agent-result', runDir: join(input.baseDir, 'run'), result, costUsd: 0.5, repaired: false, runs: 1 });
  }
}

/** A gate service with a queue of reports. Without a script it passes. */
export class FakeGates implements GateService {
  readonly calls = new CallLog();
  /** The requests of Gate 1. */
  readonly requests: SpecGateRequest[] = [];
  /** The requests of the code gates. */
  readonly codeRequests: CodeGateRequest[] = [];
  /** The requests of the install before an agent. */
  readonly installs: InstallRequest[] = [];
  /** What the install does instead of its success. */
  installFailure: (() => Promise<string | undefined>) | undefined;
  readonly #queue: GateReport[][] = [];

  install(request: InstallRequest): Promise<string | undefined> {
    this.installs.push(request);
    return this.installFailure?.() ?? Promise.resolve(undefined);
  }

  queue(...reports: GateReport[][]): this {
    this.#queue.push(...reports);
    return this;
  }

  run(input: GateRequest): Promise<GateReport[]> {
    this.calls.record('run', input.gate);
    if (input.gate === 'code') this.codeRequests.push(input);
    else this.requests.push(input);
    const reports = this.#queue.shift() ?? [{ gate: 1, status: 'PASSED', command: '', durationMs: 1, excerpt: '', reason: 'ok', findings: [] }];
    return Promise.resolve(reports);
  }
}

/** A knowledge service with queues for `prepare` and `answer`. Without a script `prepare` is ready. */
export class FakeKnowledge implements KnowledgeStep {
  readonly calls = new CallLog();
  readonly #prepare: KnowledgeResult[] = [];
  readonly #answer: KnowledgeAnswer[] = [];
  /** Not set by default, like a knowledge step without source clones. */
  ensureSource?: NonNullable<KnowledgeStep['ensureSource']>;

  queuePrepare(...results: KnowledgeResult[]): this {
    this.#prepare.push(...results);
    return this;
  }

  queueAnswer(...results: KnowledgeAnswer[]): this {
    this.#answer.push(...results);
    return this;
  }

  prepare(repository: string, story: StoryRecord, options?: KnowledgeCallOptions): Promise<KnowledgeResult> {
    this.calls.record('prepare', repository, story.key, options);
    return Promise.resolve(this.#prepare.shift() ?? { status: 'ready', versions: { 'profile.md': '2026-10-28T09:00:00Z' } });
  }

  answer(repository: string, story: StoryRecord, answers: RoundAnswers, user: TrackerUser): Promise<KnowledgeAnswer> {
    this.calls.record('answer', repository, story.key, answers, user);
    return Promise.resolve(this.#answer.shift() ?? { status: 'approved' });
  }
}

/** Keeps the failures that the executor reports. */
export class FakeFailures implements FailureSink {
  readonly failures: StepFailure[] = [];

  report(failure: StepFailure): void {
    this.failures.push(failure);
  }
}

/** A profile service with settings that a test can change. */
export class FakeProfiles implements ProfileService {
  settingsValue: RepoSettings = { autonomy: 'full', humanReviewAreas: [] };
  envValue: Record<string, string> = {};

  env(): Promise<Record<string, string>> {
    return Promise.resolve(this.envValue);
  }

  settings(): Promise<RepoSettings> {
    return Promise.resolve(this.settingsValue);
  }
}
