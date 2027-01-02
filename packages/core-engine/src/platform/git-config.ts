import { tmpdir } from 'node:os';
import { runGit } from './git.ts';

/**
 * The git config that the calls of the orchestrator see. An agent keeps the real `HOME`, so it can write the global git config
 * while the engine runs, for example a proxy and a CA file that read the token header of the next push. So the engine copies the
 * proxy and CA settings at its start, and every call with a token uses that copy instead of the live file (AC-606.12, D-141).
 */

/** The null device, which git reads as an empty config file. */
export const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';

export interface ConfigEntry {
  scope: string;
  key: string;
  value: string;
}

/**
 * The keys of the system config that `safeGit` keeps, although it sets `GIT_CONFIG_NOSYSTEM` (AC-606.8). The installer of
 * Git for Windows writes the TLS backend there, and a company network can need it. The file is outside the checkout of an
 * agent, and `safeGit` already trusts the global config in the same way.
 */
export const SYSTEM_KEYS: ReadonlySet<string> = new Set(['http.sslbackend', 'http.sslcainfo']);

/**
 * The keys of the global config that a call with a token needs: proxy, TLS and CA settings, URL rewrites, allowed protocols and
 * folders, and the filters of the developer (Git LFS downloads files during a clone).
 */
const TOKEN_CALL_KEYS = /^(?:http|url|protocol|filter)\.|^safe\.directory$|^remote\..+\.proxy$/i;

/** The variables with which git takes settings from the environment. `CodeHost.gitAuthEnv` puts the push token into them (D-24). */
const CONFIG_VARIABLE = /^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+)$/;

/** A key that no git reads. It ends the entries of the copy in the variables of a call. */
const FROZEN_MARK = 'railhand.frozenconfig';

/** The copy of the global and system settings that the engine takes at its start. */
export interface FrozenGitConfig {
  entries: readonly (readonly [string, string])[];
  /** True when the global config has an `includeIf`. Its settings depend on a repository, so they are not in the copy. */
  conditionalIncludes: boolean;
}

/** All config entries that `git` sees in `cwd`, or `undefined` when `git` cannot list them. Listing runs no program of the config. */
async function listConfig(cwd: string | undefined, env: Record<string, string>): Promise<ConfigEntry[] | undefined> {
  try {
    const out = await runGit(['config', '--list', '-z', '--show-scope'], { ...(cwd === undefined ? {} : { cwd }), env });
    const parts = out.split('\0');
    const entries: ConfigEntry[] = [];
    for (let index = 0; index + 1 < parts.length; index += 2) {
      const text = parts[index + 1] ?? '';
      const end = text.indexOf('\n');
      // A key without `=` in the file has no value here, and git reads it as `true`.
      entries.push({ scope: parts[index] ?? '', key: end < 0 ? text : text.slice(0, end), value: end < 0 ? 'true' : text.slice(end + 1) });
    }
    return entries;
  } catch {
    return undefined;
  }
}

/**
 * The config entries with the system config. A broken system config must not hide the keys of the repository, because
 * then no dangerous key is turned off. So the second try leaves the system config out. Empty when `cwd` has no config.
 */
export async function configEntries(cwd: string | undefined, env: Record<string, string>): Promise<ConfigEntry[]> {
  return (await listConfig(cwd, env)) ?? (await listConfig(cwd, { ...env, GIT_CONFIG_NOSYSTEM: '1' })) ?? [];
}

/**
 * Takes the copy. Call it at the engine start, before an agent or a command of a repository runs. It reads outside every
 * repository. `env` adds variables, for example `GIT_CONFIG_GLOBAL` in a test.
 */
export async function readFrozenGitConfig(env: Record<string, string> = {}): Promise<FrozenGitConfig> {
  const all = await configEntries(tmpdir(), env);
  const kept = all.filter((entry) => (entry.scope === 'global' && TOKEN_CALL_KEYS.test(entry.key)) || (entry.scope === 'system' && SYSTEM_KEYS.has(entry.key)));
  return {
    // The system entries come first, so a value of the global config wins.
    entries: kept.map((entry) => [entry.key, entry.value] as const),
    conditionalIncludes: all.some((entry) => entry.scope === 'global' && entry.key.startsWith('includeif.')),
  };
}

/** The key and value pairs of the `GIT_CONFIG_*` variables, in the order in which git reads them. */
function pairsOf(env: Record<string, string>): [string, string][] {
  const count = Number(env.GIT_CONFIG_COUNT ?? 0);
  return Array.from({ length: count }, (_, index) => [env[`GIT_CONFIG_KEY_${String(index)}`] ?? '', env[`GIT_CONFIG_VALUE_${String(index)}`] ?? '']);
}

/**
 * The environment of a git call that does not use the network: without the variables that hold the token (AC-606.7).
 * Only `clone`, `fetch` and `push` need the token. A program that git starts in a local call then finds no token.
 */
export function localGitEnv(env: Record<string, string> | undefined): Record<string, string> {
  if (env === undefined) return {};
  return Object.fromEntries(Object.entries(env).filter(([name]) => !CONFIG_VARIABLE.test(name)));
}

/**
 * The variables of a call with a token: the copy, its end mark, and then the entries of `authEnv`. Git reads them in this order,
 * so the header with the token comes after each setting of the copy. The values are in the environment and not in the arguments,
 * because a proxy URL can hold a password and other users can see the arguments of a process.
 */
export function withFrozenConfig(authEnv: Record<string, string>, frozen: FrozenGitConfig): Record<string, string> {
  const pairs = [...frozen.entries, [FROZEN_MARK, 'true'] as const, ...pairsOf(authEnv)];
  const variables = pairs.flatMap(([key, value], index) => [
    [`GIT_CONFIG_KEY_${String(index)}`, key],
    [`GIT_CONFIG_VALUE_${String(index)}`, value],
  ]);
  return { ...localGitEnv(authEnv), GIT_CONFIG_COUNT: String(pairs.length), ...(Object.fromEntries(variables) as Record<string, string>) };
}

/** The entries of the copy that a call has in its variables, or `undefined` for a call without the copy. */
export function frozenEntriesOf(env: Record<string, string> | undefined): ConfigEntry[] | undefined {
  const pairs = pairsOf(env ?? {});
  const end = pairs.findIndex(([key]) => key === FROZEN_MARK);
  return end < 0 ? undefined : pairs.slice(0, end).map(([key, value]) => ({ scope: 'global', key, value }));
}
