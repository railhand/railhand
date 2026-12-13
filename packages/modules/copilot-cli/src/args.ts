import type { AgentRunInput, ToolProfile } from '@railhand/core-api';
import { creditLimit, usagePath } from './usage.ts';

/** The folder of the skills inside the run directory (`capabilities.skills.dir`). */
export const SKILLS_DIR = 'skills';
/** The environment variable that tells the CLI where the skills are (D-13). */
export const SKILLS_ENV = 'COPILOT_SKILLS_DIRS';

/** Options of `buildArgs` that the config sets. */
export interface ArgsConfig {
  /** Added at the end of the argument list. */
  extraArgs?: string[];
  /** Replaces the flags of a tool profile. */
  toolFlags?: Partial<Record<ToolProfile, string[]>>;
}

function trimmed(runDir: string): string {
  return runDir.replace(/[\\/]+$/, '');
}

/** The short prompt. The long text is in `prompt.md`, because the Windows command line has a length limit. */
export function shortPrompt(runDir: string): string {
  return `Read ${trimmed(runDir)}/prompt.md and follow the instructions in it.`;
}

/** The environment entry that points the CLI to the skills of the run (D-13). */
export function skillsEnv(runDir: string): Record<string, string> {
  return { [SKILLS_ENV]: `${trimmed(runDir)}/${SKILLS_DIR}` };
}

function defaultToolFlags(input: AgentRunInput): string[] {
  switch (input.toolProfile) {
    case 'edit-build':
      return ['--allow-all-tools'];
    case 'read-only':
      return ['--deny-tool', 'shell', '--allow-tool', 'write'];
    case 'web-research':
      return ['--deny-tool', 'shell', '--allow-tool', 'write', '--allow-tool', 'url'];
  }
}

/**
 * Builds the argument list of one `copilot` call (AC-1304.1).
 * The CLI has no flag for turns or resume, so those inputs are not used. The cost limit becomes `--max-ai-credits` (AC-1304.7),
 * and the CLI writes its usage file to the run folder (AC-1304.6).
 */
export function buildArgs(input: AgentRunInput, config: ArgsConfig): string[] {
  return [
    '-p', shortPrompt(input.runDir),
    '--add-dir', input.runDir,
    '--output-format', 'json',
    '--no-ask-user',
    '--max-ai-credits', String(creditLimit(input.maxCostUsd)),
    '--usage-output-file', usagePath(input.runDir),
    ...(config.toolFlags?.[input.toolProfile] ?? defaultToolFlags(input)),
    ...(input.model === undefined || input.model === '' ? [] : ['--model', input.model]),
    ...(input.effort === undefined || input.effort === '' ? [] : ['--reasoning-effort', input.effort]),
    ...(config.extraArgs ?? []),
  ];
}
