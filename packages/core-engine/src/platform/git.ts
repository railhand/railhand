import { OrchError } from '@railhand/core-api';
import { mask } from '../log/mask.ts';
import { exec } from './exec.ts';

/** Options of `runGit`. */
export interface RunGitOptions {
  cwd?: string;
  /** More variables for `git`, for example the token variables of `CodeHost.gitAuthEnv`. */
  env?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const KEEP = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'windir', 'ComSpec', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'SSH_AUTH_SOCK'];

/**
 * The environment of the orchestrator's own `git` calls: a short allowlist of this process env, then the given variables.
 * No prompt can wait for a person: `GIT_TERMINAL_PROMPT` and `GIT_ASKPASS` turn off the terminal, and
 * `GCM_INTERACTIVE` turns off the window of Git Credential Manager that Git for Windows starts after a 401 answer.
 */
export function gitEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of KEEP) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return { ...env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GCM_INTERACTIVE: 'never', ...extra };
}

const NETWORK_COMMANDS = new Set(['clone', 'fetch', 'pull', 'push', 'ls-remote', 'remote', 'submodule']);

/** The default time limit of a `git` call that uses the network (10 minutes, NFR-05). */
export const GIT_NETWORK_TIMEOUT_MS = 600_000;
/** The default time limit of a local `git` call (1 minute, NFR-05). */
export const GIT_LOCAL_TIMEOUT_MS = 60_000;

/** The default time limit for the arguments of a `git` call. Options before the command (`-c a=b`, `-C dir`) are skipped. */
export function defaultGitTimeoutMs(args: string[]): number {
  let index = 0;
  while (index < args.length && (args[index] ?? '').startsWith('-')) index += args[index] === '-c' || args[index] === '-C' ? 2 : 1;
  return NETWORK_COMMANDS.has(args[index] ?? '') ? GIT_NETWORK_TIMEOUT_MS : GIT_LOCAL_TIMEOUT_MS;
}

const TRANSIENT_TEXT =
  /could not resolve host|could not resolve hostname|connection (timed out|reset|refused)|failed to connect|couldn't connect|operation timed out|timed out|early eof|rpc failed|the remote end hung up|unexpected disconnect|network is unreachable|temporary failure in name resolution|ssl.*(connect|read)|gnutls_handshake|returned error: (5\d\d|429)|http (code )?(5\d\d|429)\b|too many requests|rate limit|server is busy|service unavailable|bad gateway|gateway time-?out/i;

/**
 * The error kind of a failed `git` call (FR-702). A timeout, a network failure, a server error (HTTP 5xx) and a rate limit
 * are `transient`, so the Team Lead can try again. Everything else, for example a failed login, is `permanent`.
 */
export function classifyGitFailure(stderr: string, timedOut: boolean): 'transient' | 'permanent' {
  return timedOut || TRANSIENT_TEXT.test(stderr) ? 'transient' : 'permanent';
}

/**
 * Runs `git` with an argument list and no shell. Returns the standard output.
 * Each call has a time limit: `timeoutMs`, or 10 minutes for network commands and 1 minute for the others (NFR-05).
 * A failure is an `OrchError` with the masked error text of `git`. Its kind comes from `classifyGitFailure`,
 * and an abort through `signal` is `transient`.
 */
export async function runGit(args: string[], options: RunGitOptions = {}): Promise<string> {
  const result = await exec('git', args, {
    env: gitEnv(options.env),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    timeoutMs: options.timeoutMs ?? defaultGitTimeoutMs(args),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  if (result.exitCode === 0) return result.stdout;
  const aborted = options.signal?.aborted === true && !result.timedOut;
  const reason = result.timedOut ? 'timeout' : aborted ? 'aborted' : `exit ${String(result.exitCode)}`;
  const text = mask(result.stderr.trim(), []);
  const kind = aborted ? 'transient' : classifyGitFailure(result.stderr, result.timedOut);
  throw new OrchError(kind, `git ${args[0] ?? ''} failed (${reason}): ${text}`, { system: 'git', details: { args: args.map((arg) => mask(arg, [])) } });
}
