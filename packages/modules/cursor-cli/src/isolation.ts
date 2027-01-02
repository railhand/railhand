import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentRunInput, ModuleContext } from '@railhand/core-api';
import { SHELL_ENV } from './shell.ts';

/** What `isolateRun` uses of the module context. */
export type IsolationContext = Pick<ModuleContext, 'dataDir' | 'paths' | 'error'>;

/** The environment of one run, and the removal of its folder. */
export interface Isolation {
  env: Record<string, string>;
  remove(): Promise<void>;
}

/** The variable that the Cursor CLI reads an API key from. */
const API_KEY_ENV = 'CURSOR_API_KEY';

/**
 * The API key of `cursorCli.authEnv`, or `undefined` without that key in the config. A run with an empty variable does not
 * start, because the stored login would give it less isolation than the config asks for.
 */
function apiKeyOf(ctx: IsolationContext, input: AgentRunInput, authEnv: string | undefined): string | undefined {
  if (authEnv === undefined) return undefined;
  const key = input.env[authEnv];
  if (key === undefined || key === '') throw ctx.error('permanent', `cursorCli.authEnv names ${authEnv}, but this variable is empty or not set. The run is not started`);
  return key;
}

/** A single quoted shell word. */
function quote(text: string): string {
  return `'${text.replaceAll('\'', '\'\\\'\'')}'`;
}

/**
 * Gives the commands of the agent the home of the user again, so a build finds its own settings, for example of Maven or npm.
 * zsh reads `.zshenv` of `ZDOTDIR` at each start. The CLI starts bash as interactive, and then bash reads `.bashrc` of `HOME`.
 */
async function writeShellFiles(home: string, restored: Record<string, string>): Promise<void> {
  const lines = Object.entries(restored).map(([name, value]) => `export ${name}=${quote(value)}\n`).join('');
  await writeFile(join(home, '.zshenv'), lines);
  await writeFile(join(home, '.bashrc'), lines);
}

/** Settings, and data such as the approvals of MCP servers. Without an approval, no MCP server of the checkout starts. */
function folderEnv(config: string): Record<string, string> {
  return { CURSOR_CONFIG_DIR: config, CURSOR_DATA_DIR: config };
}

/** A run with the stored login keeps the home folder of the user. Only the folder of settings and data is a new one. */
async function privateConfig(root: string): Promise<Record<string, string>> {
  const config = join(root, 'config');
  await mkdir(config, { recursive: true, mode: 0o700 });
  return { ...SHELL_ENV, ...folderEnv(config) };
}

/** What `privateHome` needs of the run. */
interface HomeRun {
  input: AgentRunInput;
  /** The API key of `authEnv`. */
  key: string;
  platform: NodeJS.Platform;
  /** The home folder that the commands of the agent get again. */
  userHome: string;
}

/** A run with an API key needs nothing of the user, so its home folder is a new one and the CLI finds nothing there. */
async function privateHome(root: string, run: HomeRun): Promise<Record<string, string>> {
  const windows = run.platform === 'win32';
  const home = join(root, 'home');
  const config = join(home, '.cursor');
  await mkdir(config, { recursive: true, mode: 0o700 });
  // The CLI downloads the marketplace plugins of the account into this path. A file in place of the folder stops that.
  await writeFile(join(config, 'plugins'), '');
  await writeShellFiles(home, { HOME: run.input.env.HOME ?? run.userHome, ...(windows ? { USERPROFILE: run.userHome } : {}) });
  return {
    ...SHELL_ENV,
    ...folderEnv(config),
    HOME: home,
    // The home folder of a Windows program comes from `USERPROFILE`.
    ...(windows ? { USERPROFILE: home } : {}),
    // The folder with the `.zshenv` of this module. No startup file of the user is there.
    ZDOTDIR: home,
    [API_KEY_ENV]: run.key,
    // The CLI keeps the login of this run in a file of the private home, and not in the keychain of the system.
    AGENT_CLI_CREDENTIAL_STORE: 'file',
  };
}

/**
 * Keeps one run away from the settings of the user as far as the login allows (AC-1303.23). The Cursor CLI has no flag for
 * this and finds the settings below the home folder. With an API key of `authEnv` the run gets a private home. With the
 * stored login the home folder stays, because the login is part of it, and this module does not link, copy or read it.
 * With `loadUserSettings` of the input, nothing is kept away (AC-606.15).
 */
export async function isolateRun(ctx: IsolationContext, input: AgentRunInput, authEnv?: string, platform: NodeJS.Platform = process.platform): Promise<Isolation> {
  const key = apiKeyOf(ctx, input, authEnv);
  if (input.loadUserSettings === true) {
    return { env: { ...SHELL_ENV, ...(key === undefined ? {} : { [API_KEY_ENV]: key }) }, remove: () => Promise.resolve() };
  }
  // The name comes from the run folder, so a new try of a unit also removes what a killed run left.
  const root = join(ctx.dataDir, 'runs', createHash('sha256').update(input.runDir).digest('hex').slice(0, 16));
  const remove = (): Promise<void> => rm(root, { recursive: true, force: true, maxRetries: 3 });
  await remove();
  try {
    const userHome = (platform === 'win32' ? input.env.USERPROFILE : input.env.HOME) ?? ctx.paths.home;
    const env = key === undefined ? await privateConfig(root) : await privateHome(root, { input, key, platform, userHome });
    return { env, remove };
  } catch (error) {
    await remove();
    throw error;
  }
}
