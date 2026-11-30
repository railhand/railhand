import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { OrchError } from '@railhand/core-api';
import type { AgentCapabilities, AgentRunInput, AgentRunner, AgentRunOutcome, AgentRunStatus } from '@railhand/core-api';
import { CallLog } from '../util/call-log.ts';
import { runGit } from '../util/git.ts';
import { loadPositions, loadScenario, savePositions, type Positions, type Scenario, type ScenarioStep } from './agent-scenario.ts';

/** Options of `FakeAgentRunner`. */
export interface FakeAgentRunnerOptions {
  /** The scenario file (YAML or JSON). Step paths are relative to its folder. */
  scenarioFile: string;
  /** Where the position of each queue is saved after each step (AC-902.4). Without it the position stays in memory. */
  stateFile?: string;
  /** The text that `version()` returns. Default `0.0.0-fake`. */
  version?: string;
  capabilities?: Partial<AgentCapabilities>;
}

/** The queue key and the index of the step that a run gets. */
interface Chosen {
  key: string;
  index: number;
  step: ScenarioStep;
}

const DEFAULT_CAPABILITIES: AgentCapabilities = { webSearch: false, sessionResume: true, model: false, skills: false, costReport: true };

/**
 * An `AgentRunner` that replays a scenario file (AC-902.2).
 * The key of a run is `<prompt ID>#<part number>`, looked up first, then `<prompt ID>`.
 * Each key has a queue of steps. A run takes the next step, applies its patch to `cwd`,
 * copies its result file to `<runDir>/result.json`, and returns its outcome.
 * A key with no step left makes the run fail with an `OrchError` that names the prompt ID and the scenario file (AC-902.3).
 */
export class FakeAgentRunner implements AgentRunner {
  readonly capabilities: AgentCapabilities;
  readonly calls = new CallLog();
  readonly #options: FakeAgentRunnerOptions;
  readonly #memory: Positions = { schemaVersion: 1, positions: {} };
  #turn: Promise<unknown> = Promise.resolve();

  constructor(options: FakeAgentRunnerOptions) {
    this.#options = options;
    this.capabilities = { ...DEFAULT_CAPABILITIES, ...options.capabilities };
  }

  version(): Promise<string> {
    return Promise.resolve(this.#options.version ?? '0.0.0-fake');
  }

  async run(input: AgentRunInput, signal: AbortSignal): Promise<AgentRunOutcome> {
    this.calls.record('run', input.unit);
    await mkdir(input.runDir, { recursive: true });
    const logFile = join(input.runDir, 'agent.log');
    if (signal.aborted) {
      await writeFile(logFile, 'The run was aborted before it started.\n');
      return { status: 'failed', logFile, message: 'The run was aborted before it started.' };
    }
    const scenario = await loadScenario(this.#options.scenarioFile);
    const chosen = await this.#take(scenario, input);
    const lines = chosen.step.log ?? [];
    await writeFile(logFile, [`fake agent step ${chosen.key}[${String(chosen.index)}]`, ...lines].join('\n') + '\n');
    for (const line of lines) input.onOutput(line);
    const base = dirname(this.#options.scenarioFile);
    if (chosen.step.patch !== undefined) await this.#applyPatch(resolvePath(base, chosen.step.patch), input.cwd);
    if (chosen.step.result !== undefined) await copyFile(resolvePath(base, chosen.step.result), join(input.runDir, 'result.json'));
    return toOutcome(chosen.step, input, logFile);
  }

  /** Picks the next step and moves the queue on. One call at a time, so runs at the same time get different steps. */
  #take(scenario: Scenario, input: AgentRunInput): Promise<Chosen> {
    const taken = this.#turn.then(async () => {
      const positions = await this.#positions();
      const chosen = this.#pick(scenario, positions, input);
      positions.positions[chosen.key] = chosen.index + 1;
      await this.#savePositions(positions);
      return chosen;
    });
    this.#turn = taken.catch(() => undefined);
    return taken;
  }

  #positions(): Promise<Positions> {
    const file = this.#options.stateFile;
    return file === undefined ? Promise.resolve(this.#memory) : loadPositions(file);
  }

  async #savePositions(positions: Positions): Promise<void> {
    const file = this.#options.stateFile;
    if (file !== undefined) await savePositions(file, positions);
  }

  #pick(scenario: Scenario, positions: Positions, input: AgentRunInput): Chosen {
    const { promptId, partNumber } = input.unit;
    const keys = partNumber === undefined ? [promptId] : [`${promptId}#${String(partNumber)}`, promptId];
    const key = keys.find((candidate) => scenario.steps[candidate] !== undefined);
    const index = key === undefined ? 0 : (positions.positions[key] ?? 0);
    const step = key === undefined ? undefined : scenario.steps[key]?.[index];
    if (key === undefined || step === undefined) {
      throw new OrchError(
        'permanent',
        `FakeAgentRunner has no step left for prompt "${promptId}" (keys tried: ${keys.join(', ')}) in the scenario file ${this.#options.scenarioFile}`,
        { system: 'fake-agent', details: { promptId, scenarioFile: this.#options.scenarioFile } },
      );
    }
    return { key, index, step };
  }

  async #applyPatch(patchFile: string, cwd: string): Promise<void> {
    try {
      await runGit(['apply', '--whitespace=nowarn', patchFile], { cwd });
    } catch (error) {
      throw new OrchError('permanent', `FakeAgentRunner cannot apply the patch ${patchFile} in ${cwd}: ${(error as Error).message}`, { system: 'fake-agent', cause: error });
    }
  }
}

function resolvePath(base: string, file: string): string {
  return isAbsolute(file) ? file : resolve(base, file);
}

function toOutcome(step: ScenarioStep, input: AgentRunInput, logFile: string): AgentRunOutcome {
  const status: AgentRunStatus = step.outcome ?? 'completed';
  return {
    status,
    sessionId: input.resumeSessionId ?? `fake-session-${input.unit.id}`,
    logFile,
    ...(step.costUsd === undefined ? {} : { costUsd: step.costUsd }),
    ...(step.turns === undefined ? {} : { turns: step.turns }),
    ...(step.outcome === undefined ? {} : { message: `Scripted outcome: ${step.outcome}` }),
  };
}
