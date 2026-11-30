import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentCapabilities, AgentRunInput, AgentRunOutcome, AgentRunner } from '@railhand/core-api';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import type { FixedClock } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { createLogger } from '../../src/log/logger.ts';
import { Masker } from '../../src/log/mask.ts';
import { readRunLog } from '../../src/log/run-log.ts';
import { snapshotEnv } from '../../src/runs/sandbox.ts';
import { UnitRunner } from '../../src/runs/unit-runner.ts';
import type { UnitInput } from '../../src/runs/types.ts';
import type { RunConfig, UnitRunnerDeps } from '../../src/runs/run-types.ts';
import { promptFile, roleFile, skillFile, makeStore } from '../prompts/helpers.ts';
import type { TestStore } from '../prompts/helpers.ts';

export const VALID_AGENT_RESULT = JSON.stringify({ summary: 'done', changedFiles: [], notes: [] });
export const VALID_FINDINGS = JSON.stringify({ findings: [], summary: 'ok' });

/** The behavior of one fake run. It gets the input and may write files. */
export type Behavior = (input: AgentRunInput, signal: AbortSignal) => Promise<Partial<AgentRunOutcome> | undefined> | Partial<AgentRunOutcome> | undefined;

/** An agent that records its inputs and runs a scripted behavior for each call. */
export class ScriptedAgent implements AgentRunner {
  readonly inputs: AgentRunInput[] = [];
  readonly capabilities: AgentCapabilities;
  readonly #behaviors: Behavior[];

  constructor(behaviors: Behavior[], capabilities: Partial<AgentCapabilities> = {}) {
    this.#behaviors = behaviors;
    this.capabilities = { webSearch: false, sessionResume: true, model: true, skills: false, costReport: true, ...capabilities };
  }

  version(): Promise<string> {
    return Promise.resolve('0.0.0-test');
  }

  async run(input: AgentRunInput, signal: AbortSignal): Promise<AgentRunOutcome> {
    this.inputs.push(input);
    const behavior = this.#behaviors[this.inputs.length - 1] ?? this.#behaviors[this.#behaviors.length - 1];
    const logFile = join(input.runDir, 'agent.log');
    await mkdir(input.runDir, { recursive: true });
    await writeFile(logFile, `run ${input.unit.id}\n`);
    const patch = await behavior?.(input, signal);
    return { status: 'completed', logFile, ...patch };
  }
}

/** A behavior that writes `result.json` into the run directory. */
export function writes(text: string, patch: Partial<AgentRunOutcome> = {}): Behavior {
  return async (input) => {
    await writeFile(join(input.runDir, 'result.json'), text);
    return patch;
  };
}

/** The files of a pack for the runner tests: the base pack, the repair prompt and a prompt with a skill that has scripts. */
export function runPackFiles(): Record<string, string> {
  return {
    'prompts/spec/write-spec.md': promptFile('write-spec', { schema: 'agent-result', variables: ['issueKey'], body: 'Write for {{issueKey}}.' }),
    'prompts/spec/review-spec.md': promptFile('review-spec', { role: 'quality-engineer', schema: 'findings', variables: ['spec'], skills: ['scripted'], body: 'Review {{spec}}.' }),
    'prompts/code/implement-part.md': promptFile('implement-part', { role: 'developer', schema: 'agent-result', variables: ['specPart', 'leadHint'], skills: ['code-smells'], body: 'Implement {{specPart}}. {{leadHint}}' }),
    'prompts/code/fix-gate.md': promptFile('fix-gate', { role: 'developer', schema: 'agent-result', variables: ['failedCommand'], body: 'Fix {{failedCommand}}.' }),
    'prompts/team-lead/lead-triage.md': promptFile('lead-triage', { role: 'team-lead', schema: 'lead-decision', variables: ['incident'], body: '{{incident}}' }),
    'prompts/knowledge/update-best-practices.md': promptFile('update-best-practices', { schema: 'best-practices-update', variables: ['technology', 'versionLine', 'currentFile'], body: '{{technology}} {{versionLine}} {{currentFile}}' }),
    'prompts/common/repair-result.md': promptFile('repair-result', { role: 'inherit', schema: 'agent-result', variables: ['result', 'validationErrors'], body: 'Repair {{result}} because {{validationErrors}}' }),
    'roles/architect.md': roleFile('architect', { model: 'model-a', charter: 'Architect charter.' }),
    'roles/developer.md': roleFile('developer', { model: 'model-d', skills: ['code-smells'], charter: 'Developer charter.' }),
    'roles/quality-engineer.md': roleFile('quality-engineer', { model: 'model-q', charter: 'Quality charter.' }),
    'roles/team-lead.md': roleFile('team-lead', { charter: 'Lead charter.' }),
    'skills/code-smells/SKILL.md': skillFile('code-smells'),
    'skills/scripted/SKILL.md': skillFile('scripted'),
    'skills/scripted/scripts/check.sh': '#!/bin/sh\necho ok\n',
  };
}

/** Everything a runner test needs. */
export interface RunnerKit {
  runner: UnitRunner;
  agent: ScriptedAgent;
  clock: FixedClock;
  workDir: string;
  baseDir: string;
  checkout: string;
  config: RunConfig;
  masker: Masker;
  testStore: TestStore;
  input(overrides?: Partial<UnitInput>): UnitInput;
  events(): Promise<Record<string, unknown>[]>;
}

/** Options of `makeRunner`. */
export interface RunnerOptions {
  behaviors?: Behavior[];
  capabilities?: Partial<AgentCapabilities>;
  files?: Record<string, string>;
  config?: Record<string, unknown>;
  deps?: Partial<UnitRunnerDeps>;
  env?: Record<string, string>;
}

/** Builds a runner with a fake agent, a real prompt store and temp folders. */
export async function makeRunner(t: Parameters<typeof tempDir>[0], options: RunnerOptions = {}): Promise<RunnerKit> {
  const testStore = await makeStore(t, options.files ?? runPackFiles());
  const workDir = await tempDir(t);
  const baseDir = join(workDir, 'stories', 'TASK-0001');
  const checkout = join(workDir, 'checkouts', 'TASK-0001-01');
  const clock = fixedClock('2026-10-29T08:00:00Z');
  const masker = new Masker();
  const config = CoreConfigSchema.parse(options.config ?? {});
  const agent = new ScriptedAgent(options.behaviors ?? [writes(VALID_AGENT_RESULT)], options.capabilities);
  const logger = createLogger({ clock, masker, stdout: false });
  const base = { PATH: process.env.PATH ?? '', HOME: workDir, ...options.env };
  const deps: UnitRunnerDeps = { clock, logger, masker, config, workDir, baseEnv: snapshotEnv(base), ...options.deps };
  const runner = new UnitRunner(agent, testStore.store, deps);
  return {
    runner,
    agent,
    clock,
    workDir,
    baseDir,
    checkout,
    config,
    masker,
    testStore,
    input: (overrides = {}) => ({ storyKey: 'TASK-0001', promptId: 'write-spec', round: 1, variables: { issueKey: 'TASK-0001' }, baseDir, ...overrides }),
    events: () => readRunLog(join(baseDir, 'logs', 'run-log.jsonl')),
  };
}

/** A promise that ends when the signal aborts. */
export function untilAbort(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    signal.addEventListener('abort', () => {
      resolve();
    }, { once: true });
  });
}

/** A promise that a test can end by hand. */
export function gate(): { promise: Promise<void>; open(): void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** Lets pending promise callbacks run once. */
export function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
