import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { OrchError } from '@railhand/core-api';
import { parse } from 'yaml';
import { z } from 'zod';

/** The outcomes that a step can script. The first three are in the spec. `failed` and `timeout` are additions. */
export const SCRIPTED_OUTCOMES = ['stalled', 'crashed', 'waiting-for-input', 'failed', 'timeout'] as const;

/** One step of a queue. Paths are relative to the folder of the scenario file. */
export const ScenarioStepSchema = z.strictObject({
  /** A file that is copied to `result.json` in the run directory. */
  result: z.string().min(1).optional(),
  /** A diff file that is applied to `cwd` with `git apply`. */
  patch: z.string().min(1).optional(),
  outcome: z.enum(SCRIPTED_OUTCOMES).optional(),
  costUsd: z.number().min(0).optional(),
  turns: z.number().int().min(0).optional(),
  /** Lines that the run reports through `onOutput` and writes to the log file. */
  log: z.array(z.string()).optional(),
});
export type ScenarioStep = z.infer<typeof ScenarioStepSchema>;

/** The scenario file of the fake agent (core-testkit section 3.1). */
export const ScenarioSchema = z.strictObject({
  schemaVersion: z.literal(1),
  steps: z.record(z.string(), z.array(ScenarioStepSchema)),
});
export type Scenario = z.infer<typeof ScenarioSchema>;

/** Reads and checks a scenario file (YAML or JSON). A problem is an `OrchError` that names the file. */
export async function loadScenario(file: string): Promise<Scenario> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    throw new OrchError('permanent', `FakeAgentRunner cannot read the scenario file ${file}: ${(error as Error).message}`, { system: 'fake-agent', cause: error });
  }
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    throw new OrchError('permanent', `The scenario file ${file} is not valid YAML: ${(error as Error).message}`, { system: 'fake-agent', cause: error });
  }
  const result = ScenarioSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join(', ');
    throw new OrchError('permanent', `The scenario file ${file} is not valid. ${issues}`, { system: 'fake-agent' });
  }
  return result.data;
}

/** The saved position of each queue: the number of steps that ran. */
export interface Positions {
  schemaVersion: 1;
  positions: Record<string, number>;
}

const PositionsSchema = z.strictObject({ schemaVersion: z.literal(1), positions: z.record(z.string(), z.number().int().min(0)) });

/** Reads the state file. A missing file gives empty positions. Any other problem is an `OrchError` that names the file. */
export async function loadPositions(stateFile: string): Promise<Positions> {
  let text: string;
  try {
    text = await readFile(stateFile, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { schemaVersion: 1, positions: {} };
    throw new OrchError('permanent', `FakeAgentRunner cannot read the position file ${stateFile}: ${(error as Error).message}`, { system: 'fake-agent', cause: error });
  }
  try {
    return PositionsSchema.parse(JSON.parse(text));
  } catch (error) {
    throw new OrchError('permanent', `The position file ${stateFile} is not valid. Remove it to start the scenario again.`, { system: 'fake-agent', cause: error });
  }
}

/** Writes the state file in one step (a temp file, then a rename), so a kill never leaves half a file. */
export async function savePositions(stateFile: string, positions: Positions): Promise<void> {
  await mkdir(dirname(stateFile), { recursive: true });
  const temp = `${stateFile}.tmp`;
  await writeFile(temp, `${JSON.stringify(positions, null, 2)}\n`);
  await rename(temp, stateFile);
}
