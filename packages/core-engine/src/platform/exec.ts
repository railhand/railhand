import { spawn } from 'node:child_process';
import { OrchError } from '@railhand/core-api';
import type { ExecOptions, ExecResult } from '@railhand/core-api';
import { buildSpawnPlan, resolveExecutable } from './exec-resolve.ts';
import { killTree } from './kill-tree.ts';

function stripCr(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

/** Gives each complete line of a text stream to a callback. LF and CRLF both end a line. */
class LineSplitter {
  private rest = '';
  private readonly onLine: (line: string) => void;

  constructor(onLine: (line: string) => void) {
    this.onLine = onLine;
  }

  push(chunk: string): void {
    const parts = (this.rest + chunk).split('\n');
    this.rest = parts.pop() ?? '';
    for (const part of parts) this.onLine(stripCr(part));
  }

  flush(): void {
    if (this.rest !== '') this.onLine(stripCr(this.rest));
    this.rest = '';
  }
}

function notFound(command: string, error?: Error): OrchError {
  const reason = error === undefined ? 'not found on PATH' : error.message;
  return new OrchError('permanent', `Cannot start ${command}: ${reason}`, {
    system: 'exec',
    ...(error === undefined ? {} : { cause: error }),
  });
}

/** Calls `onStall` when `touch` was not called for `ms` milliseconds. Without `ms` it does nothing. */
function stallWatch(ms: number | undefined, onStall: () => void, paused: () => boolean = () => false): { touch(): void; clear(): void } {
  let timer: NodeJS.Timeout | undefined;
  const touch = (): void => {
    if (ms === undefined) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (paused()) touch();
      else onStall();
    }, ms);
  };
  return {
    touch,
    clear: () => {
      clearTimeout(timer);
    },
  };
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

const ABORTED_RESULT: ExecResult = { exitCode: -1, stdout: '', stderr: '', timedOut: false, stalled: false };

/**
 * Runs a program with an argument list, `shell: false` and an explicit env (FR-805).
 * The helper never adds `process.env`. It finds the program on `PATH` of the given env
 * (with `PATHEXT` on Windows) and runs `.cmd` and `.bat` files through `cmd.exe`.
 * On a timeout, a stall (no output on stdout or stderr for `stallMs`) or an abort it calls `killTree`.
 * A stall sets `stalled`. A stopped program gives `exitCode` -1 when no code exists.
 * A signal that is already aborted gives `exitCode` -1 and starts nothing.
 * A program that cannot start rejects with an `OrchError` of kind `permanent`.
 */
export async function exec(command: string, args: string[], options: ExecOptions = {}): Promise<ExecResult> {
  const env = options.env ?? {};
  if (isAborted(options.signal)) return { ...ABORTED_RESULT };
  const file = await resolveExecutable(command, env);
  if (isAborted(options.signal)) return { ...ABORTED_RESULT };
  if (file === undefined) throw notFound(command);
  const plan = buildSpawnPlan(file, args, env);
  return new Promise<ExecResult>((resolve, reject) => {
    const child = spawn(plan.file, plan.args, {
      cwd: options.cwd,
      env,
      shell: false,
      detached: process.platform !== 'win32',
      windowsHide: true,
      windowsVerbatimArguments: plan.windowsVerbatimArguments,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let stalled = false;
    const outLines = new LineSplitter((line) => options.onLine?.(line, 'stdout'));
    const errLines = new LineSplitter((line) => options.onLine?.(line, 'stderr'));
    const stop = (): void => {
      if (child.pid !== undefined) void killTree(child.pid).catch(() => undefined);
    };
    const watch = stallWatch(options.stallMs, () => {
      if (timedOut) return;
      stalled = true;
      clearTimeout(timer);
      stop();
    }, options.stallPaused);
    watch.touch();
    const timer =
      options.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            if (stalled) return;
            timedOut = true;
            watch.clear();
            stop();
          }, options.timeoutMs);
    options.signal?.addEventListener('abort', stop, { once: true });
    // An abort between the first check and the listener would never fire the listener.
    if (options.signal?.aborted === true) stop();
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      watch.touch();
      stdout += chunk;
      outLines.push(chunk);
    });
    child.stderr.on('data', (chunk: string) => {
      watch.touch();
      stderr += chunk;
      errLines.push(chunk);
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.input ?? '');
    const finish = (): void => {
      clearTimeout(timer);
      watch.clear();
      options.signal?.removeEventListener('abort', stop);
    };
    child.on('error', (error) => {
      finish();
      reject(notFound(command, error));
    });
    child.on('close', (code) => {
      finish();
      outLines.flush();
      errLines.flush();
      resolve({ exitCode: code ?? -1, stdout, stderr, timedOut, stalled });
    });
  });
}
