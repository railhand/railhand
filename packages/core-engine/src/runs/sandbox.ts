/** The names that an agent process always gets when the base env has them (AC-606.1). */
export const FIXED_ENV_NAMES: readonly string[] = [
  'PATH',
  'HOME',
  // macOS: `claude` finds the login of claude.ai in the Keychain only with the user name.
  'USER',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'TEMP',
  'TMP',
  'SystemRoot',
  'ComSpec',
  'PATHEXT',
  'LANG',
  'TERM',
  // Windows: the system folders that tools look for, and the Git Bash of Claude Code. They are not set on other systems.
  'SystemDrive',
  'windir',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'CLAUDE_CODE_GIT_BASH_PATH',
];

/** Name parts that mark a secret (AC-606.2). */
const SECRET_PARTS = new Set(['TOKEN', 'SECRET', 'KEY', 'APIKEY', 'PASSWORD', 'PAT', 'CREDENTIALS']);

/** Variables with this prefix belong to the orchestrator and never reach an agent. */
export const ORCH_PREFIX = 'RAILHAND_';

/** What the sandbox lets through, beyond the fixed names. */
export interface EnvAllow {
  /** The `env` of the repository profile. A secret looking name or an `RAILHAND_` name is dropped. */
  profileEnv?: Record<string, string>;
  /** Names of build credentials from the config. They may look like secrets. */
  buildCredentials?: readonly string[];
  /** Names of the model credential of the agent module (for example the `claudeCode.authEnv` variable). */
  modelCredentials?: readonly string[];
  /** The system. It decides if names are compared without case (Windows). Default: this system. */
  platform?: NodeJS.Platform;
}

/** True when a name split at `_` has a part such as `TOKEN`, `KEY` or `PASSWORD` (without case). */
export function isSecretName(name: string): boolean {
  return name
    .toUpperCase()
    .split('_')
    .some((part) => SECRET_PARTS.has(part));
}

function startsWithOrchPrefix(name: string): boolean {
  return name.toUpperCase().startsWith(ORCH_PREFIX);
}

/** Keeps only the defined values of a `process.env` like object. */
export function snapshotEnv(env: Record<string, string | undefined>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) if (value !== undefined) result[name] = value;
  return result;
}

/**
 * Builds the explicit env of an agent process from an allowlist (FR-606).
 * It never reads `process.env`. The caller gives the base env.
 * Kept: the fixed names, the profile env without secret names, and the named credentials.
 * Dropped always: any name that starts with `RAILHAND_`, and every other name.
 */
export function buildAgentEnv(base: Record<string, string>, allow: EnvAllow = {}): Record<string, string> {
  const windows = (allow.platform ?? process.platform) === 'win32';
  const norm = (name: string): string => (windows ? name.toUpperCase() : name);
  const byName = new Map<string, string>(Object.keys(base).map((name) => [norm(name), name]));
  const env: Record<string, string> = {};
  const take = (name: string): void => {
    const key = byName.get(norm(name));
    const value = key === undefined ? undefined : base[key];
    if (key !== undefined && value !== undefined && !startsWithOrchPrefix(key)) env[key] = value;
  };
  FIXED_ENV_NAMES.forEach(take);
  const fixed = new Set(FIXED_ENV_NAMES.map(norm));
  for (const [name, value] of Object.entries(allow.profileEnv ?? {})) {
    if (fixed.has(norm(name)) || isSecretName(name) || startsWithOrchPrefix(name)) continue;
    env[name] = value;
  }
  [...(allow.buildCredentials ?? []), ...(allow.modelCredentials ?? [])].forEach(take);
  return env;
}

/** Puts a folder at the start of `PATH` (`Path` on Windows when the env has that spelling). Returns a new object. */
export function prependPath(env: Record<string, string>, dir: string, platform: NodeJS.Platform = process.platform): Record<string, string> {
  const windows = platform === 'win32';
  const separator = windows ? ';' : ':';
  const key = Object.keys(env).find((name) => (windows ? name.toUpperCase() === 'PATH' : name === 'PATH')) ?? 'PATH';
  const old = env[key];
  return { ...env, [key]: old === undefined || old === '' ? dir : `${dir}${separator}${old}` };
}
