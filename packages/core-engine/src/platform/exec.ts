import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { Readable } from 'node:stream';
import { OrchError } from '@railhand/core-api';
import type { ExecOptions, ExecResult } from '@railhand/core-api';
import { buildSpawnPlan, resolveExecutable } from './exec-resolve.ts';
import { killTree } from './kill-tree.ts';

/** The most output of stdout, and of stderr, that `exec` keeps. A program that writes more is stopped. */
export const MAX_OUTPUT_BYTES = 100 * 1024 * 1024;

/** How long `exec` still reads after the program ended, when another program holds the output open. */
const DRAIN_MS = 1000;

/** The options of `exec` inside the engine. */
export interface EngineExecOptions extends ExecOptions {
  /** The output limit of each stream. Default `MAX_OUTPUT_BYTES`. */
  maxOutputBytes?: number;
}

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
    // A long line is not split again for each new chunk, which would take quadratic time.
    if (!chunk.includes('\n')) {
      this.rest += chunk;
      return;
    }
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
function stallWatch(ms: number | undefined, onStall: () => void, paused: () => boolean = () => false): { touch: () => void; clear: () => void } {
  let timer: NodeJS.Timeout | undefined;
  let cleared = false;
  const touch = (): void => {
    if (ms === undefined || cleared) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (paused()) touch();
      else onStall();
    }, ms);
  };
  return {
    touch,
    clear: () => {
      cleared = true;
      clearTimeout(timer);
    },
  };
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

const ABORTED_RESULT: ExecResult = { exitCode: -1, stdout: '', stderr: '', timedOut: false, stalled: false };

/** The stop of the process tree of a child. */
interface TreeStop {
  stop: () => void;
  /** Ends when a started stop is done. */
  stopped: () => Promise<void>;
}

/** The limits of one run in time. `reached` notes which one stopped the program. */
interface TimeLimits {
  reached: { timedOut: boolean; stalled: boolean };
  /** Starts the stall time again. */
  touch: () => void;
  end: () => void;
}

/**
 * Stops the process tree of a child, only once. Windows has no process group and can give the ID of an ended
 * process to a new one, so only a running program is stopped there.
 */
function treeStop(child: ChildProcessWithoutNullStreams): TreeStop {
  let killing: Promise<void> | undefined;
  return {
    stop: () => {
      const ended = child.exitCode !== null || child.signalCode !== null;
      if (child.pid === undefined || (ended && process.platform === 'win32')) return;
      killing ??= killTree(child.pid).catch(() => undefined);
    },
    stopped: () => killing ?? Promise.resolve(),
  };
}

/** The time limit and the stall time of a run. The first one that ends stops the program and is noted in `reached`. */
function startTimeLimits(options: ExecOptions, stop: () => void): TimeLimits {
  const reached = { timedOut: false, stalled: false };
  let timer: NodeJS.Timeout | undefined;
  const watch = stallWatch(options.stallMs, () => {
    if (reached.timedOut) return;
    reached.stalled = true;
    clearTimeout(timer);
    stop();
  }, options.stallPaused);
  watch.touch();
  if (options.timeoutMs !== undefined) {
    timer = setTimeout(() => {
      if (reached.stalled) return;
      reached.timedOut = true;
      watch.clear();
      stop();
    }, options.timeoutMs);
  }
  return {
    reached,
    touch: watch.touch,
    end: () => {
      clearTimeout(timer);
      watch.clear();
    },
  };
}

/** The text of one output stream. */
interface Output {
  text: () => string;
  /** True when the program wrote more than the limit. The text is then not complete. */
  tooLong: () => boolean;
  /** Gives the last line to the callback when it has no line end. */
  flush: () => void;
}

/** Reads one output stream: it keeps up to `limit` bytes and gives each complete line to `onLine`. */
function readOutput(stream: Readable, limit: number, onLine: (line: string) => void, onChunk: () => void, onTooLong: () => void): Output {
  const lines = new LineSplitter(onLine);
  let text = '';
  let bytes = 0;
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    onChunk();
    if (bytes > limit) return;
    bytes += Buffer.byteLength(chunk);
    if (bytes > limit) {
      onTooLong();
      return;
    }
    text += chunk;
    lines.push(chunk);
  });
  return { text: () => text, tooLong: () => bytes > limit, flush: () => { lines.flush(); } };
}

/**
 * Calls `done` when the program ended and its output was read. What the program left in its process group is
 * stopped first, so nothing of it goes on after the call. A program outside the group can still hold the output
 * open, so the output is closed after a short time.
 */
function whenEnded(child: ChildProcessWithoutNullStreams, tree: TreeStop, onExit: () => void, done: (code: number | null) => void): void {
  let drain: NodeJS.Timeout | undefined;
  child.on('exit', () => {
    onExit();
    tree.stop();
    void tree.stopped().then(() => {
      // `setImmediate` runs after the pending reads, so output that is already there is not lost.
      drain = setTimeout(() => setImmediate(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }), DRAIN_MS);
    });
  });
  child.on('close', (code) => {
    void tree.stopped().then(() => {
      clearTimeout(drain);
      done(code);
    });
  });
}

/**
 * Runs a program with an argument list, `shell: false` and an explicit env (FR-805).
 * The helper never adds `process.env`. It finds the program on `PATH` of the given env
 * (with `PATHEXT` on Windows) and runs `.cmd` and `.bat` files through `cmd.exe`.
 * On a timeout, a stall (no output on stdout or stderr for `stallMs`) or an abort it calls `killTree`.
 * A stall sets `stalled`. A stopped program gives `exitCode` -1 when no code exists.
 * The call ends when the program ends. On macOS and Linux the rest of its process group is stopped then.
 * A signal that is already aborted gives `exitCode` -1 and starts nothing.
 * A program that cannot start, or writes more than the output limit, rejects with an `OrchError` of kind `permanent`.
 */
export async function exec(command: string, args: string[], options: EngineExecOptions = {}): Promise<ExecResult> {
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
    const tree = treeStop(child);
    const times = startTimeLimits(options, tree.stop);
    const limit = options.maxOutputBytes ?? MAX_OUTPUT_BYTES;
    const out = readOutput(child.stdout, limit, (line) => options.onLine?.(line, 'stdout'), times.touch, tree.stop);
    const err = readOutput(child.stderr, limit, (line) => options.onLine?.(line, 'stderr'), times.touch, tree.stop);
    options.signal?.addEventListener('abort', tree.stop, { once: true });
    // An abort between the first check and the listener would never fire the listener.
    if (options.signal?.aborted === true) tree.stop();
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.input ?? '');
    const finish = (): void => {
      times.end();
      options.signal?.removeEventListener('abort', tree.stop);
    };
    child.on('error', (error) => {
      finish();
      reject(notFound(command, error));
    });
    whenEnded(child, tree, finish, (code) => {
      out.flush();
      err.flush();
      if (out.tooLong() || err.tooLong()) reject(new OrchError('permanent', `${command} wrote more than ${String(limit)} bytes of output, so it was stopped`, { system: 'exec' }));
      else resolve({ exitCode: code ?? -1, stdout: out.text(), stderr: err.text(), ...times.reached });
    });
  });
}
