import { spawn } from 'node:child_process';
import { resolveTestCommand, testSpawnPlan } from '../../packages/core-testkit/src/util/win-spawn.ts';

/** Output of a finished process. */
export interface RunResult {
  readonly code: number;
  readonly stdout: Buffer;
  readonly stderr: string;
}

/** Options of `runCapture`. */
export interface RunOptions {
  /** The full environment of the program. Default: the environment of this process. */
  readonly env?: NodeJS.ProcessEnv;
  /** The program is stopped after this time. Default: 10 minutes. */
  readonly timeoutMs?: number;
  /** The text for stdin. Default: the program gets no stdin. */
  readonly input?: string;
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Runs a program with an argument list (no shell) and collects its output. On Windows a `.cmd` program such as `npm`
 * runs through `cmd.exe` with escaped arguments, the same way as the fake programs of the tests.
 * A program that cannot start gives the code 127. A program that is stopped by the timeout gives a code other than 0.
 */
export async function runCapture(command: string, args: string[], cwd: string, options: RunOptions = {}): Promise<RunResult> {
  return await new Promise((resolve) => {
    // The `timeout` option of `spawn` keeps its timer after an error on Node.js 24.12, so the process would wait 10 minutes.
    const env = options.env ?? process.env;
    const plan = testSpawnPlan(resolveTestCommand(command, env), args, env);
    const child = spawn(plan.file, plan.args, { cwd, env: options.env, windowsVerbatimArguments: plan.windowsVerbatimArguments, stdio: ['pipe', 'pipe', 'pipe'] });
    // A program that ends without reading its stdin closes the pipe, which is no error here.
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.input);
    const timer = setTimeout(() => child.kill(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: 127, stdout: Buffer.alloc(0), stderr: error.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') });
    });
  });
}
