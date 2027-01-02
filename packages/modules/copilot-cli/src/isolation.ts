import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { AgentRunInput, ModuleContext } from '@railhand/core-api';

/**
 * The keys of the user's `config.json` that sign in. The token is in the system keychain. `authTokens`, or `copilotTokens` of an
 * older sign-in, holds it only without a keychain. The CLI 1.0.129 reads both.
 */
const LOGIN_KEYS = ['loggedInUsers', 'lastLoggedInUser', 'authTokens', 'copilotTokens'];
/**
 * The keys of the user's `settings.json` that a run keeps: the proxy, without which some computers cannot reach the service,
 * the URLs that the user blocks, and the choice to not update the program. None of them adds a tool or a text for the agent.
 */
const SETTINGS_KEYS = ['proxyUrl', 'proxyKerberosServicePrincipal', 'deniedUrls', 'autoUpdate'];
/**
 * The settings that every run gets (AC-1304.9). Connectors are services that the user connected to the GitHub account. The CLI
 * can get their tools with the sign-in, so an empty config folder and `--disable-builtin-mcps` do not stop them.
 */
const FIXED_SETTINGS = { connectors: false };

/**
 * Turns off what the environment of a run could switch on (AC-1304.8):
 * - `COPILOT_ALLOW_ALL=true` trusts the folder, and then the CLI runs hooks, MCP servers and plugins of the checkout.
 * - The CLI reads the login shell of the user for its shell tool. That brings back secrets of the profile and puts the real `git`
 *   before the wrapper on `PATH`.
 * - Extensions of a project are JavaScript files that the CLI runs.
 */
const FIXED_ENV = {
  COPILOT_ALLOW_ALL: 'false',
  COPILOT_DISABLE_LOGIN_SHELL_ENV: '1',
  GITHUB_COPILOT_PROMPT_MODE_EXTENSIONS: 'false',
};

const GIT_INIT_TIMEOUT_MS = 20_000;

/** What `isolateRun` uses of the module context. */
export type IsolationContext = Pick<ModuleContext, 'exec' | 'error' | 'logger' | 'paths' | 'dataDir'>;

/** Where and with what environment the CLI of one run starts. */
export interface Isolation {
  cwd: string;
  env: Record<string, string>;
  /** Removes the folders of the run. */
  remove(): Promise<void>;
}

/** Reads a JSON file of the CLI, which can start with comment lines. A missing file gives no keys, and a broken one a warning. */
async function readObject(ctx: IsolationContext, path: string): Promise<Record<string, unknown>> {
  try {
    const text = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '').replace(/^\s*\/\/.*$/gm, '');
    const data: unknown = JSON.parse(text);
    if (typeof data === 'object' && data !== null && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
  }
  ctx.logger.warn(`${basename(path)} of the Copilot CLI cannot be read, so the run does not get its values`, { path });
  return {};
}

async function writePrivate(path: string, data: object): Promise<void> {
  await writeFile(path, JSON.stringify(data), { mode: 0o600 });
}

/** The values of these keys in a JSON file of the user. A key that the file does not have is left out. */
async function copiedKeys(ctx: IsolationContext, path: string, keys: readonly string[]): Promise<Record<string, unknown>> {
  const data = await readObject(ctx, path);
  return Object.fromEntries(keys.filter((key) => data[key] !== undefined).map((key) => [key, data[key]]));
}

/**
 * Makes the config folder of the run (`COPILOT_HOME`, AC-1304.9). The CLI then finds no MCP servers, hooks, skills, agents,
 * instructions, plugins, trusted folders or saved permissions of the user. Only the keys above are copied.
 */
async function writeConfigFolder(ctx: IsolationContext, env: Record<string, string>, home: string): Promise<void> {
  const own = env.COPILOT_HOME;
  const user = own === undefined || own === '' ? join(ctx.paths.home, '.copilot') : own;
  await mkdir(home, { mode: 0o700 });
  const login = await copiedKeys(ctx, join(user, 'config.json'), LOGIN_KEYS);
  if (Object.keys(login).length > 0) await writePrivate(join(home, 'config.json'), login);
  const settings = await copiedKeys(ctx, join(user, 'settings.json'), SETTINGS_KEYS);
  await writePrivate(join(home, 'settings.json'), { ...settings, ...FIXED_SETTINGS });
}

/**
 * Makes an empty git repository for a run that must not start in its own folder (AC-1304.10). The CLI reads skills and agents of
 * the working folder and, outside of a git repository, of each folder above it, for example `~/.agents/skills`.
 */
async function makeWorkFolder(ctx: IsolationContext, path: string): Promise<string> {
  await mkdir(path);
  const result = await ctx.exec('git', ['init', '--quiet'], { cwd: path, timeoutMs: GIT_INIT_TIMEOUT_MS });
  if (result.exitCode !== 0) throw ctx.error('permanent', `Cannot make the work folder of the run: "git init" failed with exit code ${String(result.exitCode)}`, { path });
  return realpath(path);
}

/**
 * Lets the file tools read the checkout of a review request without loading anything from it. The file is what `/add-dir --save`
 * of the CLI writes. The flag `--add-dir` would also load the skills and agents of the checkout (CLI 1.0.129).
 */
async function grantCheckout(home: string, work: string, checkout: string): Promise<void> {
  await writePrivate(join(home, 'permissions-config.json'), { locations: { [work]: { allowed_directories: [await realpath(checkout)] } } });
}

/**
 * Prepares the folders and the environment that keep one run away from the settings of the user and of a foreign checkout.
 * With `loadUserSettings` of the input, the run keeps the config folder of the user and its own working folder (AC-1304.23).
 */
export async function isolateRun(ctx: IsolationContext, input: AgentRunInput): Promise<Isolation> {
  if (input.loadUserSettings === true) return { cwd: input.cwd, env: FIXED_ENV, remove: () => Promise.resolve() };
  // The name comes from the run folder, so a new try of a unit also removes what a killed run left.
  const root = join(ctx.dataDir, 'runs', createHash('sha256').update(input.runDir).digest('hex').slice(0, 16));
  const remove = (): Promise<void> => rm(root, { recursive: true, force: true, maxRetries: 3 });
  await remove();
  try {
    await mkdir(root, { recursive: true, mode: 0o700 });
    const home = join(root, 'home');
    await writeConfigFolder(ctx, input.env, home);
    let cwd = input.cwd;
    if (input.untrustedCheckout === true || input.cwd === input.runDir) {
      cwd = await makeWorkFolder(ctx, join(root, 'work'));
      if (input.cwd !== input.runDir) await grantCheckout(home, cwd, input.cwd);
    }
    return { cwd, env: { ...FIXED_ENV, COPILOT_HOME: home }, remove };
  } catch (error) {
    await remove();
    throw error;
  }
}
