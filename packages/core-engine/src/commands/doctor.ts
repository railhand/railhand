import type { CommandIo } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import { notifierIds } from '../engine/ports.ts';
import { localModelDoctorLines } from '../local-model/checks.ts';
import type { LocalModelStart } from '../local-model/start.ts';
import { snapshotEnv } from '../runs/sandbox.ts';
import type { ExecFn } from '../plugins/add.ts';
import { webBlock } from '../plugins/selection.ts';
import type { StartedModules } from '../plugins/start-modules.ts';
import type { StartError } from '../plugins/types.ts';
import type { PreparedStart } from '../plugins/start.ts';
import { printRoles } from './doctor-roles.ts';
import { describeOverrides, describePlugin } from './plugin-list.ts';

/** The oldest `gitleaks` that has the commands `dir` and `stdin` (D-14). */
export const MIN_GITLEAKS = '8.19';

/** What `doctor` needs besides the prepared start. */
export interface DoctorOptions {
  prepared: PreparedStart;
  exec: ExecFn;
  /** The start errors of `startChecks`. */
  startErrors: StartError[];
  /** The result of `startModules` with the command `doctor`. */
  modules: StartedModules;
  env: Record<string, string | undefined>;
  /** The probe of the local server. Not set when the config has no `localModel` (FR-219). */
  localModel?: LocalModelStart;
  /** Stops the tool calls. The default is no signal. */
  signal?: AbortSignal;
}

/** Compares two versions such as `8.19.2` and `8.19`. Returns a negative number when `a` is older. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** The time limit of one version call. */
const TOOL_TIMEOUT_MS = 10_000;

const GITLEAKS_RELEASES = 'https://github.com/gitleaks/gitleaks/releases';

/** The version of a tool, or the reason why there is none. A tool that is not installed has no reason. */
interface Probe {
  version?: string;
  reason?: string;
}

async function probe(exec: ExecFn, command: string, args: string[], env: Record<string, string>, signal?: AbortSignal): Promise<Probe> {
  try {
    const result = await exec(command, args, { env, timeoutMs: TOOL_TIMEOUT_MS, ...(signal === undefined ? {} : { signal }) });
    if (result.timedOut) return { reason: `it hit the time limit of ${String(TOOL_TIMEOUT_MS / 1000)} seconds` };
    const version = /\d+\.\d+(\.\d+)?/.exec(`${result.stdout}\n${result.stderr}`)?.[0];
    if (result.exitCode !== 0 || version === undefined) return { reason: `it exited with code ${String(result.exitCode)} and no version` };
    return { version };
  } catch (error) {
    const message = errorMessage(error);
    return /ENOENT|not found on PATH/.test(message) ? {} : { reason: message };
  }
}

/** The text after `<tool>: ` for a tool that has no version. */
function missing(found: Probe, hint: string): string {
  return found.reason === undefined ? `MISSING. ${hint}` : `FAILED (${found.reason}). ${hint}`;
}

/** Prints the versions of `git` and `gitleaks`. Returns false when a tool is missing or `gitleaks` is too old. */
async function printTools(options: DoctorOptions, io: CommandIo): Promise<boolean> {
  const env = snapshotEnv(options.env);
  const git = await probe(options.exec, 'git', ['--version'], env, options.signal);
  const leaks = await probe(options.exec, 'gitleaks', ['version'], env, options.signal);
  io.out(`git: ${git.version ?? missing(git, 'Install git')}`);
  if (leaks.version === undefined) io.out(`gitleaks: ${missing(leaks, `Install gitleaks ${MIN_GITLEAKS} or newer from ${GITLEAKS_RELEASES}`)}`);
  else if (compareVersions(leaks.version, MIN_GITLEAKS) < 0) io.out(`gitleaks: ${leaks.version} is too old. The minimum is ${MIN_GITLEAKS}`);
  else io.out(`gitleaks: ${leaks.version}`);
  return git.version !== undefined && leaks.version !== undefined && compareVersions(leaks.version, MIN_GITLEAKS) >= 0;
}

/** Prints the notifiers that are on and a warning when only `console` is on (AC-212.2). */
function printNotifiers(options: DoctorOptions, io: CommandIo): void {
  // `console` is always on and is printed first, also when `modules.notifiers` names it.
  const ids = notifierIds(options.prepared.loaded.config.modules).filter((id) => id !== 'console');
  io.out(`Notifiers: ${['console', ...ids].join(', ')}`);
  if (ids.length === 0) io.out('warning: No notifier except console is on. Nobody is told about a question, a spec to review or a blocked story. Name one in modules.notifiers.');
}

/** Says if agent runs load the settings of the user, and names the risk when they do (AC-606.18). */
function printUserSettings(options: DoctorOptions, io: CommandIo): void {
  if (!options.prepared.loaded.config.agent.loadUserSettings) {
    io.out('User settings of agent runs: agent.loadUserSettings is false. A warning of the agent module above names what it cannot keep away');
    return;
  }
  io.out('warning: agent.loadUserSettings is true. Agent runs load your own settings, plugins, skills and MCP servers, so a run can use your tools and read your data. A review request stays isolated.');
}

/** Prints the result of each module check with its warnings. */
function printModuleChecks(options: DoctorOptions, io: CommandIo): void {
  io.out('Module checks:');
  for (const check of options.modules.checks) {
    io.out(`  ${check.moduleId}: ${check.ok ? 'ok' : 'FAILED'} (${check.message})`);
    for (const warning of check.warnings) io.out(`    warning: ${warning}`);
  }
  if (options.modules.checks.length === 0) io.out('  none');
}

/** Prints the lines of the local model (AC-219.3). Returns true when the probe failed. */
function printLocalModel(options: DoctorOptions, io: CommandIo): boolean {
  if (options.localModel === undefined) return false;
  const { lines, failed } = localModelDoctorLines(options.localModel.block, options.localModel.outcome);
  for (const line of lines) io.out(line);
  return failed;
}

/** True when `git config <key>` gives a value. A failed call counts as no value. */
async function hasGitValue(options: DoctorOptions, key: string): Promise<boolean> {
  try {
    const result = await options.exec('git', ['config', '--get', key], { env: snapshotEnv(options.env), timeoutMs: TOOL_TIMEOUT_MS, ...(options.signal === undefined ? {} : { signal: options.signal }) });
    return !result.timedOut && result.exitCode === 0 && result.stdout.trim() !== '';
  } catch {
    return false;
  }
}

/** Says where the git author comes from, and warns when there is none (AC-213.4). It never prints the name or the e-mail. */
async function printGitAuthor(options: DoctorOptions, io: CommandIo): Promise<void> {
  const { user } = options.prepared.loaded.config;
  if (user.name !== undefined && user.email !== undefined) {
    io.out('Git author: user.name and user.email of the config');
    return;
  }
  if ((await hasGitValue(options, 'user.name')) && (await hasGitValue(options, 'user.email'))) {
    io.out('Git author: the git config of this machine');
    return;
  }
  io.out('warning: user.name and user.email are not both set, and git has no identity. The first commit fails with Author identity unknown. Set both keys (docs/identities.md).');
}

/**
 * Prints why `serve` would start without the web page: the module of the login method in `web.auth` started and made no
 * login method, as `auth-oidc` and `auth-ldap` do without their block (AC-212.3). No module can see this, because each one
 * reads only its own block. A missing plugin is a start check and a failed module is a module check, so they are not
 * repeated here. Returns true when a line was printed.
 */
function printWebLogin(options: DoctorOptions, io: CommandIo): boolean {
  const { config } = options.prepared.loaded;
  const auth = webBlock(config)?.auth;
  if (auth === undefined) return false;
  const module = options.modules.live.find(({ plugin }) => plugin.manifest.provides.adapters.some((adapter) => adapter.port === 'AuthProvider' && adapter.id === auth));
  if (module === undefined || module.instance.adapters.some((entry) => entry.port === 'AuthProvider' && entry.id === auth)) return false;
  const missing = module.plugin.manifest.configKeys.filter((key) => config[key] === undefined).map((key) => `"${key}"`);
  const reason = missing.length > 0 ? `the config has no block ${missing.join(', ')}` : `the module of this login method does not offer it`;
  const fix = missing.length > 0 ? 'Add the block' : 'Check its config';
  io.out(`Web page problem: web.auth is "${auth}", but ${reason}, so serve starts without the web page. ${fix} or change web.auth`);
  return true;
}

/**
 * `railhand doctor` (AC-212.2): the same as `plugin list`, the `zod` version of each plugin, the
 * result of each module check, the model and the effort of each role, the use of the user settings (AC-606.18), the
 * notifiers that are on, the source of the git author, start errors, and the versions of `git` and `gitleaks`.
 * Exit code 1 when `gitleaks` or `git` is missing, `gitleaks` is older than 8.19, a check or start rule fails, or the login
 * method of the web page is missing.
 */
export async function doctorCommand(options: DoctorOptions, io: CommandIo): Promise<number> {
  const { registry } = options.prepared;
  io.out('Plugins:');
  for (const plugin of registry.plugins) {
    for (const line of describePlugin(plugin)) io.out(line);
    io.out(`  zod: ${plugin.zodVersion ?? 'not used'}`);
  }
  for (const line of describeOverrides(registry)) io.out(line);
  printModuleChecks(options, io);
  const webFailed = printWebLogin(options, io);
  const localFailed = printLocalModel(options, io);
  const adapters = options.modules.live.flatMap((module) => module.instance.adapters);
  await printRoles({ config: options.prepared.loaded.config, registry, adapters, localModel: options.localModel }, io);
  printUserSettings(options, io);
  printNotifiers(options, io);
  await printGitAuthor(options, io);
  const problems = [...options.startErrors, ...(options.localModel?.errors ?? []), ...options.modules.errors.filter((error) => !options.modules.checks.some((check) => check.packageName === error.package))];
  for (const problem of problems) io.out(`Start problem: ${problem.message}`);
  const toolsOk = await printTools(options, io);
  const checksOk = options.modules.checks.every((check) => check.ok);
  return toolsOk && checksOk && problems.length === 0 && !localFailed && !webFailed ? 0 : 1;
}
