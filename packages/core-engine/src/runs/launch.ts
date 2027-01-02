import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentCapabilities, AgentRunInput, AgentRunOutcome, OrchError, Role } from '@railhand/core-api';
import { errorMessage, isOrchError } from '@railhand/core-api';
import { maskFile } from '../log/mask-file.ts';
import type { Masker } from '../log/mask.ts';
import { isRegularFileInside } from '../platform/regular-file.ts';
import type { GitCheck } from './git-guard.ts';
import { checkReadOnly, snapshotRun } from './guard.ts';
import type { RunSnapshot } from './guard.ts';
import { isLocalRun } from './prepare.ts';
import type { PreparedRun } from './prepare.ts';
import { isGuarded } from './profiles.ts';
import type { LocalRunDeps, RunServices, RunSpec } from './run-types.ts';
import { dropCredentials, withLocalNoProxy } from './local-env.ts';
import { buildAgentEnv } from './sandbox.ts';
import { startWatchdog } from './watchdog.ts';
import type { TripReason } from './watchdog.ts';
import { wrapperEnv } from './wrappers.ts';

const DEFAULT_GRACE_MS = 10_000;

/** The model that the agent gets for a role: none without the `model` capability (AC-604.4). */
export function passedModel(capabilities: AgentCapabilities, role: Pick<Role, 'model'>): string | undefined {
  return capabilities.model && role.model !== '' ? role.model : undefined;
}

/** The effort that the agent gets for a role: none for an agent without effort levels (AC-604.5). */
export function passedEffort(capabilities: AgentCapabilities, role: Pick<Role, 'effort'>): string | undefined {
  const effort = role.effort ?? '';
  return (capabilities.effortLevels?.length ?? 0) > 0 && effort !== '' ? effort : undefined;
}

/** The model of a run (AC-604.4). */
export function modelOf(services: RunServices, spec: RunSpec): string | undefined {
  return passedModel(services.agent.capabilities, spec.role);
}

/** The effort of a run (AC-604.5). */
export function effortOf(services: RunServices, spec: RunSpec): string | undefined {
  return passedEffort(services.agent.capabilities, spec.role);
}

/** The env of a run with a local model: no cloud credential, and the server is not reached through a proxy (AC-608.2, AC-608.3). */
function localEnv(env: Record<string, string>, local: LocalRunDeps, platform: NodeJS.Platform): Record<string, string> {
  return withLocalNoProxy(dropCredentials(env, local.drop, platform, local.probe.target.apiKeyEnv), local.probe.target.baseUrl);
}

/** Drops the local server key from a cloud run in mixed mode, unless the cloud module explicitly uses the same key name (AC-608.11). */
function cloudEnv(built: Record<string, string>, local: LocalRunDeps | undefined, modelCredentials: readonly string[], platform: NodeJS.Platform): Record<string, string> {
  const localKey = local?.probe.target.apiKeyEnv;
  if (localKey === undefined) return built;
  const same = (name: string): boolean => (platform === 'win32' ? name.toUpperCase() === localKey.toUpperCase() : name === localKey);
  return modelCredentials.some(same) ? built : dropCredentials(built, [localKey], platform);
}

/** The sandbox env of a run: the allowlist, then the folder of the `git` and `gh` wrappers first on `PATH` (FR-606). */
export async function sandboxEnv(services: RunServices, spec: RunSpec): Promise<Record<string, string>> {
  const { deps } = services;
  const platform = deps.platform ?? process.platform;
  const useLocal = isLocalRun(services, spec.role.id) && deps.local !== undefined;
  const allow = useLocal && deps.local !== undefined
    ? { buildCredentials: deps.envAllow?.buildCredentials ?? [], modelCredentials: deps.local.probe.target.apiKeyEnv === undefined ? [] : [deps.local.probe.target.apiKeyEnv] }
    : deps.envAllow;
  const built = buildAgentEnv(deps.baseEnv, {
    ...allow,
    platform,
    ...(spec.profileEnv === undefined ? {} : { profileEnv: spec.profileEnv }),
  });
  const env = useLocal && deps.local !== undefined ? localEnv(built, deps.local, platform) : cloudEnv(built, deps.local, allow?.modelCredentials ?? [], platform);
  return wrapperEnv(env, await services.wrapperDir(), platform);
}

/** `loadUserSettings` of the config. A run on the code of another person is always isolated (AC-606.16). */
function userSettings(services: RunServices, spec: RunSpec): Pick<AgentRunInput, 'loadUserSettings'> {
  return services.deps.config.agent.loadUserSettings && spec.untrustedCheckout !== true ? { loadUserSettings: true } : {};
}

function agentInput(services: RunServices, spec: RunSpec, prepared: PreparedRun, env: Record<string, string>, alive: Required<Pick<AgentRunInput, 'onOutput' | 'onToolState'>>): AgentRunInput {
  const model = modelOf(services, spec);
  const effort = effortOf(services, spec);
  const useLocal = isLocalRun(services, spec.role.id) && services.deps.local !== undefined;
  return {
    unit: spec.unit,
    runDir: spec.runDir,
    cwd: spec.checkout ?? spec.runDir,
    ...(spec.untrustedCheckout === true ? { untrustedCheckout: true } : {}),
    ...userSettings(services, spec),
    promptFile: prepared.promptFile,
    toolProfile: spec.profile,
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(useLocal && services.deps.local !== undefined ? { localModel: services.deps.local.probe.target } : {}),
    maxTurns: spec.limits.maxTurns,
    maxCostUsd: spec.limits.maxCostUsd,
    timeoutMs: spec.limits.timeoutMs,
    stallMs: spec.limits.stallMs,
    env,
    ...alive,
  };
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * The outcome of a run that ended with a thrown error. An `OrchError` of the module (HTTP 429, 5xx, a login problem) keeps its
 * kind outside this outcome (see `Executed.error`). The module puts the cost and the turns of the run in `error.details`,
 * so they are copied here and `limits.maxStoryCostUsd` counts a failed run too (D-12).
 */
function crashed(runDir: string, error: unknown): AgentRunOutcome {
  const message = isOrchError(error) ? `${error.kind}: ${error.message}` : errorMessage(error);
  const costUsd = isOrchError(error) ? numberOf(error.details?.costUsd) : undefined;
  const turns = isOrchError(error) ? numberOf(error.details?.turns) : undefined;
  return { status: 'crashed', logFile: join(runDir, 'agent.log'), message, ...(costUsd === undefined ? {} : { costUsd }), ...(turns === undefined ? {} : { turns }) };
}

const TRIP_TEXT: Record<TripReason, string> = {
  stalled: 'No output line arrived for the stall time, so the run was stopped',
  timeout: 'The run was longer than the time limit, so it was stopped',
};

/**
 * Calls the agent module with a watchdog (AC-602.1). The watchdog aborts the signal when no output line arrives
 * for `stallMs` while no tool runs, or the run is longer than `timeoutMs`. The module stops the process tree on abort (FR-805).
 * The status of such a run is `stalled` or `timeout`, whatever the module reports.
 */
async function callAgent(services: RunServices, spec: RunSpec, input: AgentRunInput, controller: AbortController, tripped: Promise<void>): Promise<AgentRunOutcome | 'grace'> {
  const { clock } = services.deps;
  const grace = new AbortController();
  const graceWait = tripped.then(() => clock.sleep(services.deps.graceMs ?? DEFAULT_GRACE_MS, grace.signal)).then(
    () => 'grace' as const,
    () => 'ended' as const,
  );
  const signal = spec.signal === undefined ? controller.signal : AbortSignal.any([controller.signal, spec.signal]);
  try {
    const result = await Promise.race([services.agent.run(input, signal), graceWait]);
    return result === 'ended' ? 'grace' : result;
  } finally {
    grace.abort();
  }
}

async function runWithWatchdog(services: RunServices, spec: RunSpec, prepared: PreparedRun, env: Record<string, string>): Promise<{ outcome: AgentRunOutcome; error?: OrchError }> {
  const controller = new AbortController();
  let trip: () => void = () => undefined;
  const tripped = new Promise<void>((resolve) => {
    trip = resolve;
  });
  const watchdog = startWatchdog({
    clock: services.deps.clock,
    stallMs: spec.limits.stallMs,
    timeoutMs: spec.limits.timeoutMs,
    onTrip: () => {
      controller.abort();
      trip();
    },
  });
  const input = agentInput(services, spec, prepared, env, {
    onOutput: () => {
      watchdog.touch();
    },
    onToolState: (running) => {
      watchdog.toolRunning(running);
    },
  });
  let outcome: AgentRunOutcome;
  let thrown: OrchError | undefined;
  try {
    const called = await callAgent(services, spec, input, controller, tripped);
    outcome = called === 'grace' ? { status: 'crashed', logFile: join(spec.runDir, 'agent.log'), message: 'The agent did not stop after the process tree was stopped' } : called;
  } catch (error) {
    outcome = crashed(spec.runDir, error);
    if (isOrchError(error)) thrown = error;
  } finally {
    watchdog.stop();
  }
  const reason = watchdog.tripped();
  // A run that the watchdog stopped is a stall or a time out, whatever error the stop caused.
  if (reason !== undefined) return { outcome: { ...outcome, status: reason, message: TRIP_TEXT[reason] } };
  return thrown === undefined ? { outcome } : { outcome, error: thrown };
}

/**
 * Makes sure that `agent.log` exists and hides secrets in it, whatever its size is (AC-804.3).
 * The agent can write the run directory, so a log that is a link or a special file is replaced and never written through.
 */
async function saveLog(runDir: string, outcome: AgentRunOutcome, masker: Masker): Promise<AgentRunOutcome> {
  const own = join(runDir, 'agent.log');
  const logFile = outcome.logFile === '' ? own : outcome.logFile;
  if (!(await isRegularFileInside(runDir, logFile))) {
    // A junction to a folder is a link too. `rm` removes the link and never its target.
    await rm(own, { recursive: true, force: true });
    await writeFile(own, `${masker.mask(outcome.message ?? `The agent run ended with the status ${outcome.status}`)}\n`);
    return { ...outcome, logFile: own };
  }
  await maskFile(logFile, masker);
  return { ...outcome, logFile };
}

/** The end of one agent run. */
export interface Executed {
  outcome: AgentRunOutcome;
  /** The `OrchError` that the agent module threw (HTTP 429 or 5xx, a login problem). Its kind, system and status reach the Team Lead (AC-702.1, AC-702.7). */
  error?: OrchError;
  /** The problems that the read-only guard found and fixed (D-31). */
  violations: string[];
  /** The changes of the git settings of the checkout that the agent made. They were restored (D-37). */
  gitChanges?: string[];
  /** Set when the git settings could not be checked or restored. It has the kind `permanent`. */
  gitError?: OrchError;
}

/** What the git guard found. With `gitError` the checkout is not safe, so no `git` command must run in it. */
async function checkGit(open: GitCheck | undefined): Promise<{ gitChanges: string[]; gitError?: OrchError }> {
  if (open === undefined) return { gitChanges: [] };
  try {
    return { gitChanges: await open.check() };
  } catch (error) {
    if (!isOrchError(error)) throw error;
    const changes = error.details?.changes;
    return { gitChanges: Array.isArray(changes) ? changes.map(String) : [], gitError: error };
  }
}

/**
 * Starts the agent, waits for its end, saves the log, and for a read-only or web research run
 * checks and reverts changes of the checkout and the run directory (AC-606.6).
 */
export async function launchRun(services: RunServices, spec: RunSpec, prepared: PreparedRun): Promise<Executed> {
  const env = await sandboxEnv(services, spec);
  const gitCheck = spec.checkout === undefined ? undefined : await services.gitGuard.open(spec.checkout);
  // A run that cannot start, for example on a checkout with changes, closes the git check, so no record of it stays.
  const snapshot: RunSnapshot | undefined = isGuarded(spec.profile)
    ? await snapshotRun(spec.runDir, spec.checkout).catch(async (cause: unknown) => {
        await checkGit(gitCheck);
        throw cause;
      })
    : undefined;
  const { outcome: started, error } = await runWithWatchdog(services, spec, prepared, env);
  // A failed log save must not skip the checks below, so its error is thrown after them.
  let saveError: Error | undefined;
  const outcome = await saveLog(spec.runDir, started, services.deps.masker).catch((error: unknown) => {
    saveError = error instanceof Error ? error : new Error(String(error));
    return started;
  });
  // The git settings are checked and restored first, so no later `git` call of the orchestrator can run code of the agent.
  const git = await checkGit(gitCheck);
  const checkout = git.gitError === undefined ? spec.checkout : undefined;
  const report = snapshot === undefined ? undefined : await checkReadOnly(snapshot, spec.runDir, checkout);
  if (saveError !== undefined) throw saveError;
  return { outcome, violations: report?.violations ?? [], ...git, ...(error === undefined ? {} : { error }) };
}
