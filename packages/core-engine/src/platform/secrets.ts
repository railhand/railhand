import { OrchError } from '@railhand/core-api';
import type { ExecResult, ModuleSecrets } from '@railhand/core-api';
import type { Masker } from '../log/mask.ts';
import { envValue } from './exec-resolve.ts';

/** The message of AC-812.3. */
export const KEYCHAIN_UNSUPPORTED = 'keychain not supported on Windows, use an environment variable';

/** The prefix that selects a keychain entry in `secrets.get`. A name without it is an environment variable. */
export const KEYCHAIN_PREFIX = 'keychain:';

/** Runs a program for the keychain call. Tests replace it. */
export type RunCommand = (command: string, args: string[]) => Promise<ExecResult>;

/** Parts of the secrets reader. */
export interface SecretsDeps {
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  masker: Masker;
  runCommand: RunCommand;
}

/** The program and arguments that read a keychain entry, or an error on Windows (AC-812.3). */
export function keychainCommand(entry: string, platform: NodeJS.Platform): { command: string; args: string[] } {
  if (platform === 'win32') throw new OrchError('permanent', KEYCHAIN_UNSUPPORTED, { system: 'secrets' });
  if (platform === 'darwin') return { command: 'security', args: ['find-generic-password', '-w', '-s', entry] };
  return { command: 'secret-tool', args: ['lookup', 'service', entry] };
}

async function readKeychain(entry: string, deps: SecretsDeps): Promise<string | undefined> {
  const { command, args } = keychainCommand(entry, deps.platform);
  try {
    const result = await deps.runCommand(command, args);
    const value = result.stdout.replace(/\r?\n$/, '');
    return result.exitCode === 0 && value !== '' ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The `ctx.secrets` of a module (AC-812.3). `get('NAME')` reads the environment variable.
 * `get('keychain:entry')` runs `security find-generic-password -w -s entry` on macOS
 * and `secret-tool lookup service entry` on Linux. On Windows it throws. A missing or empty secret gives `undefined`.
 * Each value that is read is registered for masking (AC-804.2).
 */
export function createSecrets(deps: SecretsDeps): ModuleSecrets {
  return {
    async get(name) {
      const raw = name.startsWith(KEYCHAIN_PREFIX) ? await readKeychain(name.slice(KEYCHAIN_PREFIX.length), deps) : envValue(deps.env, name, deps.platform);
      const value = raw === '' ? undefined : raw;
      deps.masker.register(value);
      return value;
    },
  };
}

/** Lists the paths of config keys that end with `Keychain` and have a value, for example `github.tokenKeychain`. */
export function findKeychainKeys(config: unknown, prefix = ''): string[] {
  if (Array.isArray(config)) return config.flatMap((item, index) => findKeychainKeys(item, `${prefix}${String(index)}.`));
  if (config === null || typeof config !== 'object') return [];
  return Object.entries(config).flatMap(([key, value]) => {
    if (key.endsWith('Keychain') && typeof value === 'string' && value !== '') return [`${prefix}${key}`];
    return findKeychainKeys(value, `${prefix}${key}.`);
  });
}

/** Fails the start when a config block has a `*Keychain` key on Windows (AC-812.3). */
export function assertKeychainSupported(config: unknown, platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'win32') return;
  const keys = findKeychainKeys(config);
  if (keys.length > 0) {
    throw new OrchError('permanent', `${KEYCHAIN_UNSUPPORTED} (${keys.join(', ')})`, { system: 'secrets', details: { keys } });
  }
}
