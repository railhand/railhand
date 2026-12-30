import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { exists } from './lib/files.ts';
import type { Runner } from './lib/pack.ts';
import { spawnRunner } from './lib/pack.ts';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

/**
 * Free flag check of the three agent CLIs (AC-1307.6). It runs `railhand doctor` of the built `packages/cli` once for each
 * agent module. `doctor` asks the installed CLI about each flag that the module can write, and it starts no model and needs no login.
 * The script fails when a flag is unknown, when the CLI cannot start, or when `doctor` itself cannot run. It also fails when
 * `doctor` does not report a flag that does not exist, because then the check cannot find any unknown flag.
 * It is for the nightly workflow `agent-cli-flags.yml`, and a person can run it with the CLIs on the machine.
 */

/** The agent modules that have a free flag check. */
export const AGENTS = ['claude-code', 'cursor-cli', 'copilot-cli'] as const;

/** One agent module ID. */
export type AgentId = (typeof AGENTS)[number];

/** The config block of each agent module. Each block has the key `extraArgs`. */
const CONFIG_BLOCKS: Record<AgentId, string> = { 'claude-code': 'claudeCode', 'cursor-cli': 'cursorCli', 'copilot-cli': 'copilotCli' };

/** A flag that no CLI has. `doctor` must report it when it is in `extraArgs`. */
const CANARY_FLAG = '--railhand-flag-canary';

/** What `checkAgentFlags` needs. */
export interface FlagCheckOptions {
  readonly root: string;
  /** An existing folder for the configs and the temp homes. */
  readonly workDir: string;
  readonly agents: readonly AgentId[];
  readonly run: Runner;
  readonly log: Log;
  readonly env: NodeJS.ProcessEnv;
}

/** A small config for `doctor` with one agent. It uses modules that need no network and no login. JSON is valid YAML. */
export function agentConfig(agent: AgentId, dir: string, extraArgs: readonly string[] = []): string {
  const block = extraArgs.length === 0 ? {} : { [CONFIG_BLOCKS[agent]]: { extraArgs } };
  return JSON.stringify({ mode: 'local', user: { name: 'flagcheck' }, modules: { tracker: 'markdown', agent }, ...block, markdown: { dir: join(dir, 'stories') }, workDir: join(dir, 'work') }, null, 2);
}

/** The lines of the block of one module in the part `Module checks:` of the `doctor` output. */
function moduleBlock(output: string, moduleId: string): string[] | undefined {
  const lines = output.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`  ${moduleId}: `));
  if (start < 0) return undefined;
  const block = [lines[start] ?? ''];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('    ')) break;
    block.push(line);
  }
  return block;
}

/** The findings for one agent in the output of `doctor`: a missing or failed check, and each warning of the check. */
export function agentFindings(agent: AgentId, output: string): string[] {
  const block = moduleBlock(output, agent);
  if (block === undefined) return [`${agent}: doctor printed no check for this agent`];
  const [first = '', ...rest] = block;
  const findings: string[] = [];
  if (first.startsWith(`  ${agent}: FAILED`)) findings.push(`${agent}: the check failed. ${first.slice(`  ${agent}: `.length)}`);
  for (const line of rest) {
    const warning = /^ {4}warning: (.*)$/.exec(line)?.[1];
    if (warning !== undefined) findings.push(`${agent}: ${warning}`);
  }
  return findings;
}

/** The built `railhand` program that runs `doctor`. */
function cliBin(root: string): string {
  return join(root, 'packages', 'cli', 'dist', 'bin.js');
}

/** Runs `doctor` once for one agent and returns the findings of its output. */
async function checkOne(agent: AgentId, options: FlagCheckOptions, extraArgs: readonly string[] = []): Promise<string[]> {
  const home = join(options.workDir, agent);
  await mkdir(home, { recursive: true });
  const config = join(options.workDir, `${agent}.json`);
  await writeFile(config, agentConfig(agent, home, extraArgs));
  const env = { ...options.env, HOME: home, USERPROFILE: home };
  const result = await options.run(process.execPath, [cliBin(options.root), 'doctor', '--config', config], { cwd: options.root, env });
  // Exit code 1 is allowed: `doctor` also fails for a missing `gitleaks`, which this check does not need.
  if (result.code !== 0 && result.code !== 1) return [`${agent}: doctor ended with exit code ${String(result.code)}. ${result.stderr.trim()}`.trim()];
  return agentFindings(agent, result.stdout);
}

/** Runs the check for each agent. Returns the exit code: 0 pass, 1 fail. */
export async function checkAgentFlags(options: FlagCheckOptions): Promise<number> {
  const bin = cliBin(options.root);
  if (!(await exists(bin))) {
    options.log(`FAIL: ${bin} does not exist. Run npm run build first.`);
    return 1;
  }
  const findings: string[] = [];
  for (const agent of options.agents) {
    const found = await checkOne(agent, options);
    options.log(found.length === 0 ? `${agent}: ok, the installed CLI knows every flag of the module` : `${agent}: ${String(found.length)} finding(s)`);
    findings.push(...found);
  }
  for (const line of findings) options.log(`FAIL: ${line}`);
  options.log(findings.length === 0 ? `check-agent-flags passed for ${options.agents.join(', ')}.` : `check-agent-flags failed with ${String(findings.length)} finding(s).`);
  return findings.length === 0 ? 0 : 1;
}

/**
 * Checks that the flag check can fail: `doctor` runs again with a flag that does not exist, and it must report it. Without this,
 * a new text of a CLI for an unknown flag or a failing `--help` would look like a pass. Returns the exit code: 0 pass, 1 fail.
 */
async function checkDetection(options: FlagCheckOptions): Promise<number> {
  let code = 0;
  for (const agent of options.agents) {
    const found = await checkOne(agent, options, [CANARY_FLAG]);
    if (found.some((line) => line.includes(CANARY_FLAG))) continue;
    options.log(`FAIL: ${agent}: doctor did not report the flag ${CANARY_FLAG}, which does not exist. So its check cannot find an unknown flag.`);
    code = 1;
  }
  if (code !== 0) options.log('check-agent-flags failed: the pass above says nothing for these CLIs.');
  return code;
}

function chooseAgents(names: readonly string[]): AgentId[] | undefined {
  if (names.length === 0) return [...AGENTS];
  const chosen = AGENTS.filter((agent) => names.includes(agent));
  return chosen.length === names.length ? chosen : undefined;
}

/** Entry point: `node scripts/check-agent-flags.ts [claude-code] [cursor-cli] [copilot-cli]`. No name means all three. */
export async function main(root: string, argv: readonly string[], log: Log): Promise<number> {
  const agents = chooseAgents(parseArgs({ args: [...argv], allowPositionals: true, options: {} }).positionals);
  if (agents === undefined) {
    log(`Unknown agent. Use one or more of: ${AGENTS.join(', ')}.`);
    return 2;
  }
  const workDir = await mkdtemp(join(tmpdir(), 'railhand-agent-flags-'));
  try {
    const options = { root, workDir, agents, run: spawnRunner, log, env: process.env };
    const code = await checkAgentFlags(options);
    // A pass counts only when the same check also finds a flag that does not exist.
    return code === 0 ? await checkDetection(options) : code;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  process.exitCode = await main(join(import.meta.dirname, '..'), process.argv.slice(2), consoleLog);
}
