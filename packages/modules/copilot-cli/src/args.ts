import type { AgentRunInput, ToolProfile } from '@railhand/core-api';
import { creditLimit, usagePath } from './usage.ts';

/** The folder of the skills inside the run directory (`capabilities.skills.dir`). */
export const SKILLS_DIR = 'skills';
/** The environment variable that tells the CLI where the skills are (D-13). */
export const SKILLS_ENV = 'COPILOT_SKILLS_DIRS';

/**
 * Tools of the CLI that no run gets (AC-1304.8). Checked with the CLI 1.0.129:
 * - `lsp` starts the command of `.github/lsp.json` of the checkout, also in a folder that is not trusted and without the shell tool.
 * - `task` and the workflow tools start custom agents of the checkout, and the CLI then starts the `mcp-servers` of the agent file.
 * - The code search tools search GitHub with the sign-in of the user, which the `gh` wrapper cannot block.
 * - `session_store_sql` reads the past sessions of the user in the cloud, of every repository, with the same sign-in and without a
 *   permission, so also a review request could copy them into its answer.
 */
const EXCLUDED_TOOLS = ['lsp', 'task', 'run_dynamic_workflow', 'dynamic_workflows_manage', 'lexical_code_search', 'semantic_code_search', 'session_store_sql'];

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
    // The flags that keep a run isolated are not part of `toolFlags`, so a config cannot drop them by accident.
    '--disable-builtin-mcps',
    `--excluded-tools=${EXCLUDED_TOOLS.join(',')}`,
    // The CLI copies the session history to the GitHub account by default, and the history holds the code and the story.
    '--sync-session=off',
    ...(input.untrustedCheckout === true ? ['--no-custom-instructions'] : []),
    ...(config.toolFlags?.[input.toolProfile] ?? defaultToolFlags(input)),
    ...(input.model === undefined || input.model === '' ? [] : ['--model', input.model]),
    ...(input.effort === undefined || input.effort === '' ? [] : ['--reasoning-effort', input.effort]),
    ...(config.extraArgs ?? []),
  ];
}
