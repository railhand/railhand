import { join } from 'node:path';
import { loadPositions, loadScenario } from '@railhand/core-testkit';
import type { E2eEnv } from './env.ts';
import { readExpected } from './snapshot.ts';

/** The state file of the fake agent in the work folder (`e2e/plugins/fake-agent`, AC-902.4). */
export function positionFileOf(env: E2eEnv): string {
  return join(env.workDir, 'modules', 'fake-agent', 'position.json');
}

/** How many steps of each queue ran. A queue that never ran is not in the result. */
export async function agentPositions(env: E2eEnv): Promise<Record<string, number>> {
  return (await loadPositions(positionFileOf(env))).positions;
}

/** Options of `assertAllStepsUsed`. */
export interface StepsOptions {
  /** A kill hook stopped a call in this run. Then a unit may run again, so the optional steps may be used. Default false. */
  killed?: boolean;
}

/**
 * The queues of the scenario that do not match their steps, as text lines like `review-plan: 2 of 6 steps ran, at least 4 must run`.
 * `optionalSteps` of `expected.yaml` maps a queue to the number of steps at its end that exist for a rerun after a kill (see
 * `fixtures/scenarios/README.md`). Without a kill a queue must run exactly `steps - optional` times: a step that did not run is a
 * skipped unit, and a run of an optional step is a unit that ran twice without a reason. With a kill the count may be anywhere between
 * the two. A queue that ran more than its steps cannot happen: the fake agent fails that run.
 */
export async function unusedSteps(env: E2eEnv, options: StepsOptions = {}): Promise<string[]> {
  const scenario = await loadScenario(join(env.scenarioDir, 'scenario.yaml'));
  const optional = ((await readExpected(env)).optionalSteps ?? {}) as Record<string, number>;
  const positions = await agentPositions(env);
  const problems: string[] = [];
  for (const name of Object.keys(optional)) {
    if (scenario.steps[name] === undefined) problems.push(`optionalSteps names the queue ${name} that the scenario does not have`);
  }
  for (const [name, steps] of Object.entries(scenario.steps)) {
    const used = positions[name] ?? 0;
    const allowed = optional[name] ?? 0;
    const least = steps.length - allowed;
    const most = options.killed === true ? steps.length : least;
    if (allowed > steps.length) problems.push(`${name}: optionalSteps ${String(allowed)} is more than the ${String(steps.length)} steps of the queue`);
    else if (used < least) problems.push(`${name}: ${String(used)} of ${String(steps.length)} steps ran, at least ${String(least)} must run`);
    else if (used > most) problems.push(`${name}: ${String(used)} of ${String(steps.length)} steps ran, at most ${String(most)} may run without a kill`);
  }
  return problems;
}

/**
 * Checks at the end of a scenario run that the engine used each scripted step of the fake agent, so a skipped unit (for example
 * a review or the repair run) cannot pass unseen (validation M-5). The queues that the scenario marks as optional keep their last steps.
 */
export async function assertAllStepsUsed(env: E2eEnv, options: StepsOptions = {}): Promise<void> {
  const problems = await unusedSteps(env, options);
  if (problems.length > 0) throw new Error(`The steps of the fake agent do not match the scenario:\n${problems.join('\n')}\nPosition: ${JSON.stringify(await agentPositions(env))}`);
}

/** Checks that no agent run happened in this environment (the tests that do not run a story). */
export async function assertNoAgentRun(env: E2eEnv): Promise<void> {
  const positions = await agentPositions(env);
  if (Object.keys(positions).length > 0) throw new Error(`The fake agent ran, but this test starts no unit: ${JSON.stringify(positions)}`);
}
