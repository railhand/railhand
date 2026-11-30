import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { CLI_BIN } from './paths.ts';

/** What a run of `railhand` gave back. */
export interface CliResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Options of one run. `env` has extra variables for the environment of the child. */
export interface RunOptions {
  env?: Record<string, string>;
  timeoutMs?: number;
}

/** The text that a failed run shows in a test message: exit code and the end of both streams. */
export function describeRun(result: CliResult): string {
  const tail = (text: string): string => text.split('\n').slice(-40).join('\n');
  return `exit ${String(result.code)} signal ${String(result.signal)} timedOut ${String(result.timedOut)}\n--- stdout ---\n${tail(result.stdout)}\n--- stderr ---\n${tail(result.stderr)}`;
}

/** A child process of `railhand` that runs in the background. */
export interface RunningCli {
  child: ChildProcess;
  /** Resolves when the process ended. */
  result: Promise<CliResult>;
}

/**
 * Starts `node --conditions=source packages/cli/src/bin.ts <args>` (D-10) with an argument list and no shell.
 * A run that takes longer than `timeoutMs` (default 180 s) is killed with all its child processes.
 */
export function startCli(args: string[], options: { cwd: string; env: Record<string, string>; timeoutMs?: number }): RunningCli {
  // On POSIX the child leads its own process group, so a timeout can kill git and the fake agent too.
  const group = process.platform !== 'win32';
  const child = spawn(process.execPath, ['--conditions=source', CLI_BIN, ...args], { cwd: options.cwd, env: options.env, stdio: ['ignore', 'pipe', 'pipe'], detached: group });
  const result = new Promise<CliResult>((resolve, reject) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (group && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    }, options.timeoutMs ?? 180_000);
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, timedOut, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
    });
  });
  return { child, result };
}

/** Runs `railhand <args>` and waits for the end of the process. */
export function runCli(args: string[], options: { cwd: string; env: Record<string, string>; timeoutMs?: number }): Promise<CliResult> {
  return startCli(args, options).result;
}
