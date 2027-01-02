import { outputSchemas } from '@railhand/core-api';
import type { AgentRunner, PromptStore } from '@railhand/core-api';
import { RunLog } from '../log/run-log.ts';
import { usageFields } from '../log/usage.ts';
import { REPAIR_PROMPT_ID } from '../prompts/checks.ts';
import { OPTIONAL_VARIABLES } from '../prompts/variables.ts';
import { workPaths } from '../work/layout.ts';
import { GitGuard } from './git-guard.ts';
import { failure, judge, validationText } from './evaluate.ts';
import { effortOf, launchRun, modelOf } from './launch.ts';
import type { Executed } from './launch.ts';
import { isLocalRun, logRunStart, prepareRun, roleOf } from './prepare.ts';
import { limitsFor, toolProfileOf } from './profiles.ts';
import { keepInvalidResult, RESULT_FILE, readResult, withExtraCheck } from './result.ts';
import type { ResultCheck } from './result.ts';
import type { RunServices, RunSpec, UnitRunnerDeps } from './run-types.ts';
import { formatUnitId, runDirOf } from './unit-id.ts';
import type { ResultExtraCheck, UnitFailure, UnitInput, UnitResult, UnitSuccess } from './types.ts';
import { makeWrapperDir } from './wrapper-dir.ts';

/** The check of `result.json`, and the result itself when only the extra check refused it. */
interface Checked {
  check?: ResultCheck;
  refusedResult?: unknown;
}

/** What one agent run left behind: how it ended, and the check of its `result.json` when it completed. */
interface Attempt extends Checked {
  spec: RunSpec;
  executed: Executed;
}

async function checkRun(spec: RunSpec, extra: ResultExtraCheck | undefined): Promise<Checked> {
  const read = await readResult(spec.runDir, spec.schema);
  const check = withExtraCheck(read, extra);
  return read.ok && !check.ok ? { check, refusedResult: read.value } : { check };
}

/**
 * The one entry for work units (agent-runs section 3.1): the workflow, the gates, the knowledge service
 * and the Team Lead advisor all call `run`. A unit makes a run directory, renders `prompt.md`, starts the agent
 * in the sandbox, guards read-only runs, and reads `result.json` (FR-601, FR-602, FR-606).
 * It returns a typed result or a failure of kind `agent`. It rejects only for a mistake of the caller,
 * for example an unknown prompt or a missing variable, and for a checkout that is not safe to use.
 */
export class UnitRunner {
  readonly #services: RunServices;
  #wrapper: Promise<string> | undefined;

  constructor(agent: AgentRunner, store: PromptStore, deps: UnitRunnerDeps) {
    const runLog = (key: string): RunLog => new RunLog(workPaths(deps.workDir).runLog(key), { clock: deps.clock, masker: deps.masker });
    const gitGuard = deps.gitGuard ?? new GitGuard(workPaths(deps.workDir).gitStateDir, deps.logger);
    this.#services = { agent, store, deps: { runLog, ...deps }, gitGuard, wrapperDir: () => this.#wrapperDir() };
  }

  #wrapperDir(): Promise<string> {
    this.#wrapper ??= makeWrapperDir(this.#services.deps).catch((error: unknown) => {
      this.#wrapper = undefined;
      throw error;
    });
    return this.#wrapper;
  }

  /** Runs one unit. */
  async run(input: UnitInput): Promise<UnitResult> {
    const services = this.#services;
    const prompt = services.store.get(input.promptId);
    const unitId = formatUnitId(input);
    const vars = Object.fromEntries(OPTIONAL_VARIABLES.map((name) => [name, '']));
    const spec: RunSpec = {
      unitId,
      unit: { id: unitId, promptId: prompt.id, round: input.round, ...(input.partNumber === undefined ? {} : { partNumber: input.partNumber }) },
      storyKey: input.storyKey,
      prompt,
      role: roleOf(services, prompt),
      schemaId: prompt.outputSchema,
      schema: outputSchemas[prompt.outputSchema],
      profile: toolProfileOf(prompt.id),
      vars: { ...vars, ...input.variables },
      contextFiles: input.contextFiles ?? [],
      runDir: runDirOf(input.baseDir, unitId),
      limits: limitsFor(prompt.id, services.deps.config, input.limits),
      ...(input.checkout === undefined ? {} : { checkout: input.checkout }),
      ...(input.untrustedCheckout === true ? { untrustedCheckout: true as const } : {}),
      ...(input.profileEnv === undefined ? {} : { profileEnv: input.profileEnv }),
      ...(input.extraSkills === undefined ? {} : { extraSkills: input.extraSkills }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    };
    const first = await this.#attempt(spec, input.checkResult);
    const check = first.check;
    // No text (an empty file, or one that is too big to read) means no repair: the repair run would make up the content.
    if (check !== undefined && !check.ok && check.reason === 'invalid' && check.text.trim() !== '') return this.#finish(first, await this.#repair(first, check, input));
    return this.#finish(first, undefined);
  }

  async #attempt(spec: RunSpec, extra?: ResultExtraCheck): Promise<Attempt> {
    const services = this.#services;
    const prepared = await prepareRun(services, spec);
    await logRunStart(services, spec, prepared, { model: modelOf(services, spec), effort: effortOf(services, spec) });
    const launchedAt = services.deps.clock.now().getTime();
    const executed = await launchRun(services, spec, prepared);
    const durationMs = services.deps.clock.now().getTime() - launchedAt;
    const { outcome } = executed;
    const checked = judge(executed).kind === 'completed' ? await checkRun(spec, extra) : {};
    await services.deps.runLog?.(spec.storyKey).append({
      kind: 'agent-run-end',
      storyKey: spec.storyKey,
      unit: spec.unitId,
      status: outcome.status,
      ...(outcome.sessionId === undefined ? {} : { sessionId: outcome.sessionId }),
      ...(outcome.costUsd === undefined ? {} : { costUsd: outcome.costUsd }),
      ...(outcome.turns === undefined ? {} : { turns: outcome.turns }),
      ...usageFields(outcome.usage),
      durationMs,
      resultValid: checked.check?.ok ?? false,
      readOnlyViolations: executed.violations.length + (executed.gitChanges?.length ?? 0),
    });
    return { spec, executed, ...checked };
  }

  /** One `repair-result` run with the validation errors (AC-601.3). It has the role, schema and profile of the failed run. */
  async #repair(first: Attempt, check: Extract<ResultCheck, { ok: false }>, input: UnitInput): Promise<Attempt> {
    const prompt = this.#services.store.get(REPAIR_PROMPT_ID);
    const unitId = formatUnitId({ ...input, promptId: REPAIR_PROMPT_ID });
    await keepInvalidResult(first.spec.runDir);
    const spec: RunSpec = {
      ...first.spec,
      unitId,
      unit: { ...first.spec.unit, id: unitId, promptId: REPAIR_PROMPT_ID },
      prompt,
      runDir: runDirOf(input.baseDir, unitId, `after-${input.promptId}`),
      // Never cut the earlier result: the repair run writes all of it again, so it would lose the part that it does not see.
      vars: { ...first.spec.vars, result: check.text, validationErrors: validationText(check) },
      limits: first.spec.limits,
    };
    return this.#attempt(spec, input.checkResult);
  }

  #finish(first: Attempt, repair: Attempt | undefined): UnitResult {
    const last = repair ?? first;
    const base = {
      unitId: first.spec.unitId,
      promptId: first.spec.prompt.id,
      runDir: last.spec.runDir,
      costUsd: isLocalRun(this.#services, first.spec.role.id) ? 0 : sumCost(first, repair),
      runs: repair === undefined ? 1 : 2,
    };
    const verdict = judge(last.executed);
    if (verdict.kind === 'failed') return failure(base, verdict.outcome, verdict.message, verdict.error);
    const check = last.check;
    if (check?.ok !== true) {
      const failed = failure(base, check?.reason === 'missing' ? 'missing-result' : 'invalid-result', describe(check, repair !== undefined));
      // A repair run that broke the result must not lose the good parts of the first one.
      const refusedResult = last.refusedResult ?? first.refusedResult;
      return refusedResult === undefined ? failed : { ...failed, refusedResult };
    }
    return success(this.#services, last, base, repair !== undefined);
  }
}

function sumCost(first: Attempt, repair: Attempt | undefined): number {
  return (first.executed.outcome.costUsd ?? 0) + (repair?.executed.outcome.costUsd ?? 0);
}

function describe(check: ResultCheck | undefined, repaired: boolean): string {
  if (check === undefined || check.ok) return 'The run has no result';
  if (check.reason === 'missing') return `${check.errors.join('. ')}. The agent must write ${RESULT_FILE}, stdout is not read`;
  return `${RESULT_FILE} is not valid${repaired ? ' after one repair run' : ''}: ${check.errors.join('. ')}`;
}

function success(services: RunServices, last: Attempt, base: Pick<UnitFailure, 'unitId' | 'promptId' | 'runDir' | 'costUsd' | 'runs'>, repaired: boolean): UnitSuccess {
  const { outcome } = last.executed;
  const check = last.check;
  const result: UnitSuccess = {
    ok: true,
    ...base,
    outputSchema: last.spec.schemaId,
    result: check?.ok === true ? check.value : undefined,
    repaired,
  };
  if (outcome.sessionId !== undefined) result.sessionId = outcome.sessionId;
  if (outcome.turns !== undefined) result.turns = outcome.turns;
  return result;
}
