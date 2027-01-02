import type { AgentRunInput, ToolProfile } from '@railhand/core-api';

/** The name of the provider that the module writes into `models.json` for a local model (AC-1311.2). */
export const LOCAL_PROVIDER = 'railhand-local';

/** The options of `buildArgs`. */
export interface PiArgsConfig {
  /** The provider of the config block (`pi.provider`). */
  provider?: string;
  /** The variable of the config block (`pi.authEnv`). */
  authEnv?: string;
  /** Replaces the tools of a profile (AC-1315.1). */
  tools?: { 'read-only'?: string[] | undefined; 'edit-build'?: string[] | undefined };
  /** Added at the end of the argument list. */
  extraArgs?: string[];
  /** True when `<runDir>/skills` holds at least one skill. The runner finds out, so this function stays pure. */
  hasSkills?: boolean;
}

/** The flags that keep the resources of the user away. A run with `agent.loadUserSettings` has none of them (AC-1311.23). */
const NO_USER_RESOURCES = ['--no-extensions', '--no-mcp', '--no-skills', '--no-prompt-templates'];

/** The flags of every call. `--no-context-files` and `--no-approve` keep the files of the checkout away (D-91). */
function baseArgs(input: AgentRunInput): string[] {
  return ['--mode', 'json', '-p', '--no-session', ...(input.loadUserSettings === true ? [] : NO_USER_RESOURCES), '--no-themes', '--no-context-files', '--no-approve'];
}

/** The folder where the module keeps the `models.json` and the settings of a run. */
export function agentDirOf(runDir: string): string {
  return `${stripSlash(runDir)}/pi-agent`;
}

function stripSlash(path: string): string {
  return path.replace(/[\\/]+$/, '');
}

const READ_ONLY = ['read', 'grep', 'find', 'ls', 'write'];
const EDIT_BUILD = ['read', 'grep', 'find', 'ls', 'edit', 'write', 'bash'];

/** True for a profile that `pi` can serve. `web-research` has no tool (AC-1310.2). */
export function hasToolsFor(profile: ToolProfile): boolean {
  return profile !== 'web-research';
}

/** The tools of a profile (AC-1310.2, AC-1315.1). A replaced read-only list keeps `write`, because the run writes `result.json`. */
export function toolsFor(profile: ToolProfile, config: PiArgsConfig, platform: NodeJS.Platform): string[] {
  switch (profile) {
    case 'read-only': {
      const replaced = config.tools?.['read-only'];
      if (replaced === undefined) return READ_ONLY;
      return replaced.includes('write') ? replaced : [...replaced, 'write'];
    }
    case 'edit-build':
      return config.tools?.['edit-build'] ?? (platform === 'win32' ? [...EDIT_BUILD, 'powershell'] : EDIT_BUILD);
    case 'web-research':
      throw new Error('pi has no web search tool');
  }
}

/** True when the run uses the folder `<runDir>/pi-agent`: with a local model, or with `pi.authEnv` (AC-1311.2). */
export function usesAgentDir(input: AgentRunInput, config: PiArgsConfig): boolean {
  return input.localModel !== undefined || config.authEnv !== undefined;
}

function agentFolderArgs(input: AgentRunInput, config: PiArgsConfig): string[] {
  if (input.localModel !== undefined) return ['--agent-dir', agentDirOf(input.runDir), '--offline', '--provider', LOCAL_PROVIDER];
  if (config.authEnv !== undefined) return ['--agent-dir', agentDirOf(input.runDir), ...(config.provider === undefined ? [] : ['--provider', config.provider])];
  return config.provider === undefined ? [] : ['--provider', config.provider];
}

/**
 * Builds the argument list of one `pi` call (AC-1310.1). The prompt is not an argument. The runner sends it on stdin.
 * It throws for the profile `web-research`. The runner checks that first and gives an `OrchError`.
 */
export function buildArgs(input: AgentRunInput, config: PiArgsConfig, platform: NodeJS.Platform): string[] {
  return [
    ...baseArgs(input),
    '--tools', toolsFor(input.toolProfile, config, platform).join(','),
    ...(config.hasSkills === true ? ['--skill', `${stripSlash(input.runDir)}/skills`] : []),
    ...agentFolderArgs(input, config),
    ...(input.model === undefined || input.model === '' ? [] : ['--model', input.model]),
    ...(input.effort === undefined || input.effort === '' ? [] : ['--thinking', input.effort]),
    ...(config.extraArgs ?? []),
  ];
}
