import { spawn } from 'node:child_process';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { errorFromHttp, isOrchError, OrchError, parseStoryRecord } from '@railhand/core-api';
import type { Clock, ExecOptions, ExecResult, HttpInit, ModuleContext, ModuleLogger, RunMode } from '@railhand/core-api';
import { DEFAULT_START_TIME, fixedClock } from './clock.ts';
import { tempDir } from './temp.ts';
import { killTestChild, resolveTestCommand, testSpawnPlan } from './win-spawn.ts';

/** One line that the test logger got. */
export interface LogEntry {
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  fields?: Record<string, unknown>;
}

/** Options of `testModuleContext`. */
export interface TestModuleContextOptions {
  mode?: RunMode;
  /** The module ID. It is the `system` of errors made by `ctx.error`. Default `test-module`. */
  moduleId?: string;
  /** Secrets by name. A name that is not here gives `undefined`. */
  secrets?: Record<string, string>;
  clock?: Clock;
  /** The data folder. Default: a new temp folder. */
  dataDir?: string;
  /** The home folder in `ctx.paths.home`. Default: a folder inside the data folder, so a test never touches the real home folder. */
  home?: string;
}

/** A `ModuleContext` for module tests, with the logger lines it got. */
export interface TestModuleContext extends ModuleContext {
  readonly logs: LogEntry[];
}

function makeLogger(logs: LogEntry[]): ModuleLogger {
  const log =
    (level: LogEntry['level']) =>
    (message: string, fields?: Record<string, unknown>): void => {
      logs.push({ level, message, ...(fields === undefined ? {} : { fields }) });
    };
  return { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
}

async function request(url: string, init: HttpInit | undefined, clock: Clock, system: string): Promise<Response> {
  const { timeoutMs, ...rest } = init ?? {};
  const response = await fetch(url, { ...rest, signal: rest.signal ?? AbortSignal.timeout(timeoutMs ?? 30_000) });
  if (response.ok) return response;
  throw errorFromHttp(response.status, response.headers, clock.now(), { system, message: `HTTP ${String(response.status)} from ${url}` });
}

/** Gives each complete line of a stream to `onLine`. `flush` gives the last line that has no line break. */
function lineSplitter(emit: (line: string) => void): { push(chunk: string): void; flush(): void } {
  let rest = '';
  const give = (line: string): void => {
    emit(line.endsWith('\r') ? line.slice(0, -1) : line);
  };
  return {
    push(chunk) {
      const parts = (rest + chunk).split('\n');
      rest = parts.pop() ?? '';
      parts.forEach(give);
    },
    flush() {
      if (rest !== '') give(rest);
      rest = '';
    },
  };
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

/** The variables that a program gets when the call gives no `env`. The core passes the same names (AC-812.4). */
const DEFAULT_ENV_NAMES = [
  'PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'SystemRoot', 'ComSpec', 'PATHEXT', 'LANG', 'TERM',
  'SystemDrive', 'windir', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'CLAUDE_CODE_GIT_BASH_PATH',
];

/** The env of a call without `env`: only the names above, so no secret of the test process reaches the program. */
function defaultEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of DEFAULT_ENV_NAMES) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/**
 * Runs a program like the `exec` of the core: without a shell, with a time limit, a stall limit and an abort signal.
 * Each of the three stops the program and its children. Only one of `timedOut` and `stalled` can be true.
 */
function exec(command: string, args: string[], options: ExecOptions = {}): Promise<ExecResult> {
  if (options.signal?.aborted === true) return Promise.resolve({ exitCode: -1, stdout: '', stderr: '', timedOut: false, stalled: false });
  return new Promise((resolve, reject) => {
    const env = options.env ?? defaultEnv();
    const plan = testSpawnPlan(resolveTestCommand(command, env), args, env);
    // `detached` makes the program the leader of a process group, so `killTestChild` can also stop its children.
    const child = spawn(plan.file, plan.args, { cwd: options.cwd, env, detached: process.platform !== 'win32', windowsVerbatimArguments: plan.windowsVerbatimArguments, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let stalled = false;
    const stop = (): void => {
      killTestChild(child);
    };
    const watch = stallWatch(options.stallMs, () => {
      if (timedOut) return;
      stalled = true;
      clearTimeout(timer);
      stop();
    }, options.stallPaused);
    watch.touch();
    const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => {
      if (stalled) return;
      timedOut = true;
      watch.clear();
      stop();
    }, options.timeoutMs);
    options.signal?.addEventListener('abort', stop, { once: true });
    const outLines = lineSplitter((line) => options.onLine?.(line, 'stdout'));
    const errLines = lineSplitter((line) => options.onLine?.(line, 'stderr'));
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
    const finish = (): void => {
      clearTimeout(timer);
      watch.clear();
      options.signal?.removeEventListener('abort', stop);
    };
    child.on('error', (error) => {
      finish();
      reject(new OrchError('permanent', `Cannot start ${command}: ${error.message}`, { system: 'testkit', cause: error }));
    });
    child.on('close', (code) => {
      finish();
      outLines.flush();
      errLines.flush();
      resolve({ exitCode: code ?? -1, stdout, stderr, timedOut, stalled });
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.input ?? '');
  });
}

/** Writes a temp file in the same folder and renames it. The test version has no fsync and no Windows retry. */
async function writeFileAtomic(path: string, data: string | Uint8Array, options?: { mode?: number }): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = join(dirname(path), `.${basename(path)}.${String(process.pid)}.${String(Date.now())}.tmp`);
  try {
    await writeFile(temp, typeof data === 'string' ? data.replaceAll('\r\n', '\n').replaceAll('\r', '\n') : data, options?.mode === undefined ? {} : { mode: options.mode });
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/**
 * A `ModuleContext` for the tests of a module. HTTP uses the global `fetch` (point it to `startFakeHttp`) with a
 * timeout and without retries. `exec` runs a program without a shell. Secrets come from the options.
 * Everything the logger gets is in `logs`.
 */
export async function testModuleContext(options: TestModuleContextOptions = {}): Promise<TestModuleContext> {
  const logs: LogEntry[] = [];
  const clock = options.clock ?? fixedClock(DEFAULT_START_TIME);
  const system = options.moduleId ?? 'test-module';
  const secrets = options.secrets ?? {};
  const dataDir = options.dataDir ?? (await tempDir());
  const home = options.home ?? join(dataDir, 'home');
  return {
    logs,
    mode: options.mode ?? 'local',
    logger: makeLogger(logs),
    http: {
      request: (url, init) => request(url, init, clock, system),
      text: async (url, init) => (await request(url, init, clock, system)).text(),
      json: async <T>(url: string, init?: HttpInit) => (await (await request(url, init, clock, system)).json()) as T,
    },
    secrets: { get: (name) => Promise.resolve(secrets[name] === '' ? undefined : secrets[name]) },
    clock,
    mask: (text) => Object.values(secrets).filter((value) => value !== '').reduce((out, value) => out.replaceAll(value, '***'), text),
    error: (kind, message, details) => new OrchError(kind, message, { system, ...(details === undefined ? {} : { details }) }),
    isOrchError,
    fs: { writeFileAtomic },
    records: { parseStoryRecord },
    exec,
    paths: {
      home,
      tmp: tmpdir(),
      expand: (path) => (path === '~' ? home : /^~[\\/]/.test(path) ? `${home}${path.slice(1)}` : path),
    },
    dataDir,
  };
}
