import type { TestContext } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentRunInput, AgentRunner, LocalModelTarget, ModuleContext, RunMode } from '@railhand/core-api';
import { buildAgentRunInput, tempDir, testModuleContext } from '@railhand/core-testkit';
import { createPiRunner, type PiRunnerOptions } from '../../src/index.ts';
import { baseEnv, installFakePi, type FakePi, type FakePiOptions } from './fake-pi.ts';

export interface RunSetup {
  root: string;
  runDir: string;
  cwd: string;
  fake: FakePi;
  ctx: ModuleContext;
  runner: AgentRunner;
  input: AgentRunInput;
}

export interface SetupOptions {
  fake?: FakePiOptions;
  runner?: Partial<Omit<PiRunnerOptions, 'ctx'>>;
  input?: Partial<AgentRunInput>;
  mode?: RunMode;
  secrets?: Record<string, string>;
  /** The local model of the module context (AC-1312.4). */
  contextLocalModel?: { provider: LocalModelTarget['provider']; baseUrl: string };
  /** Skill names to put into `<runDir>/skills/`. */
  skills?: string[];
}

/** A module context with the real `exec` of the testkit (signal, line output and stall time). */
export function makeContext(options: Pick<SetupOptions, 'mode' | 'secrets' | 'contextLocalModel'> = {}): Promise<ModuleContext> {
  return testModuleContext({
    moduleId: 'pi',
    ...(options.mode === undefined ? {} : { mode: options.mode }),
    ...(options.secrets === undefined ? {} : { secrets: options.secrets }),
  }).then((ctx) => (options.contextLocalModel === undefined ? ctx : { ...ctx, localModel: options.contextLocalModel }));
}

/** The local target of the tests. */
export const TARGET: LocalModelTarget = {
  provider: 'splash',
  baseUrl: 'http://127.0.0.1:8000',
  contextWindow: 40960,
  maxOutputTokens: 32768,
  inputModalities: ['text', 'image'],
  laterSystem: true,
  apiKeyEnv: 'SPLASH_API_KEY',
};

/** Makes a temp folder with run directory, checkout, fake binary, runner and a valid input. */
export async function setupRun(t: TestContext, options: SetupOptions = {}): Promise<RunSetup> {
  const root = await tempDir(t);
  const runDir = join(root, 'run');
  const cwd = join(root, 'checkout');
  await mkdir(runDir);
  await mkdir(cwd);
  await writeFile(join(runDir, 'prompt.md'), 'Do the task.\n');
  for (const skill of options.skills ?? []) {
    await mkdir(join(runDir, 'skills', skill), { recursive: true });
    await writeFile(join(runDir, 'skills', skill, 'SKILL.md'), `---\nname: ${skill}\ndescription: test\n---\n`);
  }
  const fake = await installFakePi(join(root, 'bin'), { fixture: 'success-cloud.jsonl', ...options.fake });
  const ctx = await makeContext(options);
  const runner = createPiRunner({ ctx, command: fake.command, ...options.runner });
  const input = buildAgentRunInput({ runDir, cwd, env: baseEnv(), ...options.input });
  return { root, runDir, cwd, fake, ctx, runner, input };
}

export const NEVER = new AbortController().signal;
