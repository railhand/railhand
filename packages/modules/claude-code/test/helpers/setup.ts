import type { TestContext } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentRunInput, AgentRunner, ModuleContext, RunMode } from '@railhand/core-api';
import { buildAgentRunInput, tempDir, testModuleContext } from '@railhand/core-testkit';
import { createClaudeCodeRunner, type ClaudeCodeRunnerOptions } from '../../src/index.ts';
import { baseEnv, installFakeClaude, type FakeClaude, type FakeClaudeOptions } from './fake-claude.ts';

export interface RunSetup {
  root: string;
  runDir: string;
  cwd: string;
  fake: FakeClaude;
  ctx: ModuleContext;
  runner: AgentRunner;
  input: AgentRunInput;
}

export interface SetupOptions {
  fake?: FakeClaudeOptions;
  runner?: Partial<Omit<ClaudeCodeRunnerOptions, 'ctx'>>;
  input?: Partial<AgentRunInput>;
  mode?: RunMode;
  secrets?: Record<string, string>;
  /** Skill names to put into `<runDir>/.claude/skills/`. */
  skills?: string[];
}

/** A module context with the real `exec` of the testkit (signal, line output and stall time). */
export function makeContext(options: Pick<SetupOptions, 'mode' | 'secrets'> = {}): Promise<ModuleContext> {
  return testModuleContext({
    moduleId: 'claude-code',
    ...(options.mode === undefined ? {} : { mode: options.mode }),
    ...(options.secrets === undefined ? {} : { secrets: options.secrets }),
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
  for (const skill of options.skills ?? []) {
    await mkdir(join(runDir, '.claude', 'skills', skill), { recursive: true });
    await writeFile(join(runDir, '.claude', 'skills', skill, 'SKILL.md'), `---\nname: ${skill}\ndescription: test\n---\n`);
  }
  const fake = await installFakeClaude(join(root, 'bin'), { fixture: 'success.jsonl', ...options.fake });
  const ctx = await makeContext(options);
  const runner = createClaudeCodeRunner({ ctx, command: fake.command, ...options.runner });
  const input = buildAgentRunInput({ runDir, cwd, env: baseEnv(), ...options.input });
  return { root, runDir, cwd, fake, ctx, runner, input };
}

export const NEVER = new AbortController().signal;
