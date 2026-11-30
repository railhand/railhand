import type { TestContext } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentRunInput, AgentRunner, ModuleContext, RunMode } from '@railhand/core-api';
import { buildAgentRunInput, tempDir, testModuleContext } from '@railhand/core-testkit';
import { createCursorCliRunner, type CursorCliRunnerOptions } from '../../src/index.ts';
import { baseEnv, installFakeCursor, type FakeCursor, type FakeCursorOptions } from './fake-cursor.ts';

export interface RunSetup {
  root: string;
  runDir: string;
  cwd: string;
  fake: FakeCursor;
  ctx: ModuleContext;
  runner: AgentRunner;
  input: AgentRunInput;
}

export interface SetupOptions {
  fake?: FakeCursorOptions;
  runner?: Partial<Omit<CursorCliRunnerOptions, 'ctx'>>;
  input?: Partial<AgentRunInput>;
  mode?: RunMode;
}

/** A module context with the real `exec` of the testkit (signal, line output and stall time). */
export function makeContext(options: Pick<SetupOptions, 'mode'> = {}): Promise<ModuleContext> {
  return testModuleContext({
    moduleId: 'cursor-cli',
    ...(options.mode === undefined ? {} : { mode: options.mode }),
  });
}

/** Makes a temp folder with run directory, checkout, fake binary, runner and a valid input. */
export async function setupRun(t: TestContext, options: SetupOptions = {}): Promise<RunSetup> {
  const root = await tempDir(t);
  const runDir = join(root, 'run');
  const cwd = join(root, 'checkout');
  await mkdir(runDir);
  await mkdir(cwd);
  await writeFile(join(runDir, 'prompt.md'), 'Do the task.\n');
  const fake = await installFakeCursor(join(root, 'bin'), { fixture: 'success.jsonl', resultDir: runDir, ...options.fake });
  const ctx = await makeContext(options);
  const runner = createCursorCliRunner({ ctx, command: fake.command, ...options.runner });
  const input = buildAgentRunInput({ runDir, cwd, env: baseEnv(), ...options.input });
  return { root, runDir, cwd, fake, ctx, runner, input };
}

export const NEVER = new AbortController().signal;
