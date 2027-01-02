import type { AgentRunInput, ToolProfile } from '@railhand/core-api';

/** The settings file that the runner writes into the run directory (D-29). */
export const SETTINGS_FILE = 'claude-settings.json';
/** The content of the settings file. It turns off all hooks. */
export const SETTINGS_CONTENT = '{"disableAllHooks": true}\n';

/** Options of `buildArgs` that a wrapper can set. */
export interface ArgsConfig {
  /** Replaces the allowed tools of a profile. */
  allowedTools?: Partial<Record<ToolProfile, string[]>>;
  /** Added at the end of the argument list. */
  extraArgs?: string[];
}

/**
 * Makes a path rule that allows the Write tool for one file.
 * Claude Code gates Write (and NotebookEdit) with `Edit(path)` rules, not `Write(path)`.
 * The path uses the absolute form of the CLI: `Edit(//<absolute path>)`.
 * A Windows path `C:\a\b` becomes `//c/a/b`.
 */
export function toolPathRule(absolutePath: string): string {
  const slashed = absolutePath.replace(/\\/g, '/');
  const drive = /^([A-Za-z]):(.*)$/.exec(slashed);
  const posix = drive === null ? slashed : `/${(drive[1] ?? '').toLowerCase()}${drive[2] ?? ''}`;
  return `Edit(/${posix})`;
}

function defaultTools(profile: ToolProfile, resultRule: string): string[] {
  switch (profile) {
    case 'read-only':
      return ['Read', 'Grep', 'Glob', resultRule];
    case 'edit-build':
      return ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'];
    case 'web-research':
      return ['Read', 'WebSearch', 'WebFetch', resultRule];
  }
}

/** Strips a trailing slash so path compares and CLI flags stay stable. */
function stripSlash(path: string): string {
  return path.replace(/[\\/]+$/, '');
}

/** The allowed tools of a run (AC-1301.2). */
function allowedToolsFor(input: AgentRunInput, config: ArgsConfig): string[] {
  const resultRule = toolPathRule(`${stripSlash(input.runDir)}/result.json`);
  const replaced = config.allowedTools?.[input.toolProfile];
  if (replaced === undefined) return defaultTools(input.toolProfile, resultRule);
  // A replaced list must not take away the one write that every run needs: the file `result.json`. `edit-build` has the Edit tool already.
  return input.toolProfile === 'edit-build' || replaced.includes(resultRule) ? replaced : [...replaced, resultRule];
}

/** A local model has no web search, so no list holds `WebSearch` and the CLI is told to deny it (AC-1309.2). */
function localToolArgs(input: AgentRunInput, config: ArgsConfig): string[] {
  const tools = allowedToolsFor(input, config).filter((tool) => tool !== 'WebSearch');
  return ['--allowedTools', tools.join(','), '--disallowedTools', 'WebSearch'];
}

/**
 * Working directory of the `claude` process (D-56).
 * A review request uses `runDir` so project settings and `CLAUDE.md` of the checkout are not loaded.
 * The checkout is not an `--add-dir` folder. The read tools reach it with absolute paths, and `prompt.md` names it (AC-603.4).
 */
export function processCwd(input: AgentRunInput): string {
  return input.untrustedCheckout === true ? stripSlash(input.runDir) : input.cwd;
}

/**
 * Builds the argument list of one `claude` call (AC-1301.1, D-11). It never has `--bare`.
 * The prompt is not an argument. The runner sends it on stdin.
 *
 * The only `--add-dir` folder is `runDir`, which holds the skills of the run. Claude Code loads the skills, agents and commands
 * of every added folder, so the checkout of a review request must never be one of them (D-56).
 */
export function buildArgs(input: AgentRunInput, config: ArgsConfig): string[] {
  const runDir = stripSlash(input.runDir);
  return [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    // Without `agent.loadUserSettings` the CLI reads no settings and no MCP servers of the user (AC-1301.23).
    ...(input.loadUserSettings === true ? ['--setting-sources', 'user,project'] : ['--setting-sources', 'project', '--strict-mcp-config']),
    '--max-turns', String(input.maxTurns),
    ...(input.localModel === undefined ? ['--max-budget-usd', String(input.maxCostUsd)] : []),
    '--permission-mode', 'dontAsk',
    ...(input.localModel === undefined ? ['--allowedTools', allowedToolsFor(input, config).join(',')] : localToolArgs(input, config)),
    '--add-dir', runDir,
    '--settings', `${runDir}/${SETTINGS_FILE}`,
    ...(input.model === undefined || input.model === '' ? [] : ['--model', input.model]),
    ...(input.effort === undefined || input.effort === '' ? [] : ['--effort', input.effort]),
    ...(config.extraArgs ?? []),
  ];
}
