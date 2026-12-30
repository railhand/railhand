import { OrchError } from '@railhand/core-api';
import { runGit } from './git.ts';
import type { RunGitOptions } from './git.ts';
import { assertSafeNestedRepositories } from './nested-repositories.ts';

/**
 * `git` calls of the orchestrator in a checkout that an agent could write (D-29, D-37).
 * An agent with a shell can write `.git/hooks/*` and `.git/config`. Plain `git add`, `commit`, `push`,
 * `status` or `reset` would then run that code with the push token in the environment.
 * `safeGit` turns off every known way to run a program from repository config, ignores `.git/hooks`
 * and turns off the hooks that are set in any config (git 2.54 and newer).
 * It does not run a command that looks into a nested repository which could run a program itself.
 */

const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';

/** Fixed values that never run repository code. Command line `-c` values win over `.git/config`. */
const STATIC_CONFIG: [string, string][] = [
  ['core.hooksPath', NULL_DEVICE],
  ['core.fsmonitor', 'false'],
  ['core.sshCommand', 'ssh'],
  ['credential.helper', ''],
  ['core.askPass', ''],
  ['core.pager', 'cat'],
  ['core.editor', 'true'],
  ['sequence.editor', 'true'],
  ['protocol.ext.allow', 'never'],
  ['protocol.git.allow', 'never'],
  ['submodule.recurse', 'false'],
  // Other values start a second `git diff` inside a submodule, which runs `diff.external` of its config.
  ['diff.submodule', 'short'],
  // Windows limits a path to 260 characters without this. Other systems ignore it.
  ['core.longpaths', 'true'],
  // A proxy or a changed global config must not read the token header of a fetch or a push (AC-606.7).
  ['http.sslVerify', 'true'],
  // The auto maintenance after a commit or a fetch can run `gc.recentObjectsHook` of the repository config.
  ['maintenance.auto', 'false'],
  ['gc.auto', '0'],
];

/** Env that the caller cannot weaken. */
const SAFE_ENV: Record<string, string> = {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_ATTR_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_EDITOR: 'true',
  GIT_SEQUENCE_EDITOR: 'true',
  GIT_PAGER: 'cat',
  // A `git replace` ref of the checkout would show the gates other content than `git push` sends.
  GIT_NO_REPLACE_OBJECTS: '1',
};

const DIFF_FLAGS = ['--no-ext-diff', '--no-textconv'];
const FLAGS: Record<string, string[] | undefined> = {
  // Without this a checkout reports local changes, and for that it looks into a nested repository that it just added.
  checkout: ['--quiet'],
  diff: DIFF_FLAGS,
  log: DIFF_FLAGS,
  show: DIFF_FLAGS,
  fetch: ['--upload-pack=git-upload-pack'],
  pull: ['--upload-pack=git-upload-pack'],
  'ls-remote': ['--upload-pack=git-upload-pack'],
  clone: ['--upload-pack=git-upload-pack'],
  push: ['--receive-pack=git-receive-pack'],
};

function gpgProgram(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith('ssh.program')) return 'ssh-keygen';
  return lower.endsWith('x509.program') ? 'gpgsm' : 'gpg';
}

function neutralFilter(key: string): [string, string][] {
  const base = key.slice(0, key.lastIndexOf('.'));
  return [[key, ''], [`${base}.required`, 'false']];
}

/** `hook.<name>.command` or `.event` to `hook.<name>.enabled=false`. */
function disabledHook(key: string): [string, string][] {
  return [[`${key.slice(0, key.lastIndexOf('.'))}.enabled`, 'false']];
}

type Rules = [RegExp, (key: string) => [string, string][]][];

/** Rules for keys of the repository config whose names are chosen by the writer, so they cannot be listed up front. */
const RULES: Rules = [
  [/^filter\..+\.(clean|smudge|process)$/i, neutralFilter],
  [/^diff\..+\.textconv$/i, (key) => [[key, 'cat']]],
  [/^diff\..+\.command$/i, (key) => [[key, '']]],
  [/^merge\..+\.driver$/i, (key) => [[key, '']]],
  [/^credential\.(.+\.)?helper$/i, (key) => [[key, '']]],
  [/^pager\..+$/i, (key) => [[key, 'false']]],
  [/^core\.alternaterefscommand$/i, (key) => [[key, 'true']]],
  [/^gpg\.(.+\.)?program$/i, (key) => [[key, gpgProgram(key)]]],
  [/^gpg\.ssh\.defaultkeycommand$/i, (key) => [[key, 'false']]],
  [/^trailer\..+\.(cmd|command)$/i, (key) => [[key, '']]],
];

/**
 * Rules for keys of every config scope. The global config is included, because an agent keeps the real `HOME`.
 * For git a URL key such as `http.<url>.sslVerify` wins over `http.sslVerify`, so each URL key is set again.
 */
const ANY_SCOPE_RULES: Rules = [
  [/^hook\..+\.(command|event)$/i, disabledHook],
  [/^http\..+\.sslverify$/i, (key) => [[key, 'true']]],
];

/**
 * Keys of a nested repository that let the `git` inside it run a program: the keys above, hooks from config, and
 * `remote.<name>.uploadpack`, which a partial clone runs to get a missing object.
 */
const NESTED_KEYS: readonly RegExp[] = [...RULES.map(([pattern]) => pattern), /^hook\..+\.(command|event)$/i, /^remote\..+\.uploadpack$/i];

/**
 * Commands that never look into a nested repository. Before every other command `safeGit` checks the nested
 * repositories, so a command that is missing here is checked (fail closed).
 */
const NEVER_ENTERS: ReadonlySet<string> = new Set([
  'branch', 'cat-file', 'clone', 'config', 'fetch', 'for-each-ref', 'log', 'ls-files', 'ls-remote', 'ls-tree',
  'merge-base', 'push', 'remote', 'rev-list', 'rev-parse', 'show', 'symbolic-ref', 'update-ref',
]);

/** A proxy or a CA file of the repository config could let a local proxy read the token header. */
const NETWORK_KEY = /^(http\.(.+\.)?(proxy|sslcainfo|sslcapath)|remote\..+\.proxy)$/i;

/** A key that marks a partial clone. Git then gets a missing object from a remote, also during `status` or `diff`. */
const PARTIAL_CLONE_KEY = /^(extensions\.partialclone|remote\..+\.(promisor|partialclonefilter))$/i;

/**
 * In a partial clone git runs `remote.<name>.uploadpack` to get a missing object. For this key the first value wins,
 * so a `-c` value cannot switch it off. A partial clone with such a key stops the call (fail closed, D-37).
 */
function assertNoLazyUploadPack(entries: readonly ConfigEntry[]): void {
  const program = entries.find((entry) => /^remote\..+\.uploadpack$/i.test(entry.key) && entry.value !== 'git-upload-pack');
  if (program === undefined || !entries.some((entry) => PARTIAL_CLONE_KEY.test(entry.key))) return;
  throw new OrchError('permanent', `The git config key ${JSON.stringify(program.key)} would run a program in this partial clone. Remove it from the git config.`, { system: 'git' });
}

/**
 * The `-c` arguments that switch off the keys that match a rule. Without `rules` these are the keys of the
 * repository config that can run a program. Git splits a `-c` value at the first `=`, so a dangerous key that
 * has an `=` cannot be switched off. Such a key stops the call (fail closed, D-37).
 */
export function neutralizeKeys(keys: string[], rules: Rules = RULES): string[] {
  const out = new Map<string, string>();
  for (const key of keys) {
    for (const [pattern, make] of rules) {
      if (!pattern.test(key)) continue;
      if (key.includes('=')) throw new OrchError('permanent', `The git config key ${JSON.stringify(key)} can run a program or weaken a check and cannot be neutralized. Remove it from the git config.`, { system: 'git' });
      for (const [name, value] of make(key)) out.set(name, value);
    }
  }
  return [...out].flatMap(([name, value]) => ['-c', `${name}=${value}`]);
}

/**
 * The keys of the system config that `safeGit` keeps, although it sets `GIT_CONFIG_NOSYSTEM` (AC-606.8). The installer of
 * Git for Windows writes the TLS backend there, and a company network can need it. The file is outside the checkout of an
 * agent, and `safeGit` already trusts the global config in the same way.
 */
const SYSTEM_KEYS: ReadonlySet<string> = new Set(['http.sslbackend', 'http.sslcainfo']);

interface ConfigEntry {
  scope: string;
  key: string;
  value: string;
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
      entries.push({ scope: parts[index] ?? '', key: end < 0 ? text : text.slice(0, end), value: end < 0 ? '' : text.slice(end + 1) });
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
async function configEntries(cwd: string | undefined, env: Record<string, string>): Promise<ConfigEntry[]> {
  return (await listConfig(cwd, env)) ?? (await listConfig(cwd, { ...env, GIT_CONFIG_NOSYSTEM: '1' })) ?? [];
}

/** The names of the keys in the local and worktree config of the repository. */
function localKeys(entries: readonly ConfigEntry[]): string[] {
  return entries.filter((entry) => entry.scope === 'local' || entry.scope === 'worktree').map((entry) => entry.key);
}

/**
 * The rule for the proxy and CA keys of the repository config. `-c` cannot remove a key, so the key gets the value that
 * the developer (or a kept system key) has for it or for the general `http.` key. So a company proxy keeps working.
 * Without such a value the key gets an empty one: git then uses no proxy, and a network call with an empty CA key fails.
 */
function networkRules(entries: readonly ConfigEntry[]): Rules {
  const trusted = entries.filter((entry) => entry.scope === 'global' || (entry.scope === 'system' && SYSTEM_KEYS.has(entry.key)));
  // The global entries come after the system entries, so they win.
  const values = new Map(trusted.map((entry) => [entry.key, entry.value]));
  const valueOf = (key: string): string => values.get(key) ?? values.get(`http.${key.slice(key.lastIndexOf('.') + 1)}`) ?? '';
  return [[NETWORK_KEY, (key) => [[key, valueOf(key)]]]];
}

/** The `-c` arguments for the kept keys of the system config. The config of the developer still wins over the system config. */
function keptSystemConfig(entries: readonly ConfigEntry[]): string[] {
  const own = new Set(entries.filter((entry) => entry.scope === 'global').map((entry) => entry.key));
  return entries.filter((entry) => entry.scope === 'system' && SYSTEM_KEYS.has(entry.key) && !own.has(entry.key)).flatMap((entry) => ['-c', `${entry.key}=${entry.value}`]);
}

/** Index of the subcommand: the first word that is not `-c <value>` or another option. */
function subcommandIndex(args: string[]): number {
  let index = 0;
  while (index < args.length) {
    const word = args[index] ?? '';
    if (word === '-c' || word === '-C') index += 2;
    else if (word.startsWith('-')) index += 1;
    else return index;
  }
  return -1;
}

/**
 * Options that a `-c` value cannot set. `git diff`, `log` and `show` get `--no-ext-diff --no-textconv`, so no diff driver runs.
 * Network commands get the fixed `--upload-pack` or `--receive-pack`, because `remote.<name>.uploadpack` in the repository
 * config wins over a `-c` value. A local remote path would run that command in a shell.
 */
function withFlags(args: string[]): string[] {
  const index = subcommandIndex(args);
  const name = args[index] ?? '';
  const flags = FLAGS[name];
  return flags === undefined ? args : [...args.slice(0, index + 1), ...flags, ...args.slice(index + 1)];
}

/** The variables with which git takes settings from the environment. `CodeHost.gitAuthEnv` puts the push token into them (D-24). */
const AUTH_VARIABLE = /^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+)$/;

/**
 * The environment of a git call that does not use the network: without the variables that hold the token (AC-606.7).
 * Only `clone`, `fetch` and `push` need the token. A program that git starts in a local call then finds no token.
 */
export function localGitEnv(env: Record<string, string> | undefined): Record<string, string> {
  if (env === undefined) return {};
  return Object.fromEntries(Object.entries(env).filter(([name]) => !AUTH_VARIABLE.test(name)));
}

/** Checks the nested repositories of the folder of a call. These `git` calls only read, and they never get the token. */
function checkNested(statics: string[], options: RunGitOptions): Promise<void> {
  const env = { ...localGitEnv(options.env), ...SAFE_ENV };
  return assertSafeNestedRepositories(options.cwd ?? '.', NESTED_KEYS, (args, cwd) => runGit([...statics, ...args], { ...options, cwd, env }));
}

/** Like `runGit`, but safe for a checkout that an agent could write. Same options and errors as `runGit`. */
export async function safeGit(args: string[], options: RunGitOptions = {}): Promise<string> {
  const statics = STATIC_CONFIG.flatMap(([key, value]) => ['-c', `${key}=${value}`]);
  const entries = await configEntries(options.cwd, localGitEnv(options.env));
  assertNoLazyUploadPack(entries);
  const dynamic = [
    ...neutralizeKeys(localKeys(entries), [...RULES, ...networkRules(entries)]),
    ...neutralizeKeys(entries.map((entry) => entry.key), ANY_SCOPE_RULES),
  ];
  try {
    if (!NEVER_ENTERS.has(args[subcommandIndex(args)] ?? '')) await checkNested(statics, options);
    return await runGit([...keptSystemConfig(entries), ...statics, ...dynamic, ...withFlags(args)], { ...options, env: { ...options.env, ...SAFE_ENV } });
  } catch (error) {
    // `runGit` names the first argument, which is `-c` here, so name the real subcommand again.
    if (!(error instanceof OrchError)) throw error;
    const name = args[subcommandIndex(args)] ?? '';
    throw new OrchError(error.kind, error.message.replace(/^git -c failed/, `git ${name} failed`), {
      system: error.system,
      cause: error,
      ...(error.details === undefined ? {} : { details: error.details }),
    });
  }
}
