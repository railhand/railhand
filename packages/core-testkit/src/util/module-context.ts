import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { errorCode, errorFromHttp, errorMessage, hideHome, isOrchError, OrchError, parseStoryRecord } from '@railhand/core-api';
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

/** What the HTTP helpers of the test context need. */
interface HttpDeps {
  clock: Clock;
  system: string;
  mask(text: string): string;
}

/** The URL without query and fragment, so a token in the query never reaches an error message. */
function safeUrl(url: string, deps: HttpDeps): string {
  return deps.mask(url.split(/[?#]/)[0] ?? url);
}

/** The error that the core gives when `fetch` itself fails: a network error or a timeout. */
function networkError(error: unknown, url: string, deps: HttpDeps): OrchError {
  const cause = (error as { cause?: { message?: string } }).cause?.message;
  const reason = cause === undefined ? errorMessage(error) : `${errorMessage(error)} (${cause})`;
  return new OrchError('transient', `HTTP call to ${safeUrl(url, deps)} failed: ${deps.mask(reason)}`, { system: deps.system, cause: error });
}

/** One `fetch` with a time limit of 30 s. It gives the same errors as `ctx.http` of the core, but it never retries. */
async function request(url: string, init: HttpInit | undefined, deps: HttpDeps): Promise<Response> {
  const { timeoutMs, ...rest } = init ?? {};
  const timeout = AbortSignal.timeout(timeoutMs ?? 30_000);
  let response: Response;
  try {
    response = await fetch(url, { ...rest, signal: rest.signal ? AbortSignal.any([rest.signal, timeout]) : timeout });
  } catch (error) {
    // An abort of the caller is not a failed call, so it stays as it is.
    if (rest.signal?.aborted === true) throw error;
    throw networkError(error, url, deps);
  }
  if (response.ok) return response;
  // As the core does: the error of a 403 has the start of the answer text.
  const details = response.status === 403 ? { responseText: deps.mask(await response.text().catch(() => '')).slice(0, 500) } : undefined;
  throw errorFromHttp(response.status, response.headers, deps.clock.now(), {
    system: deps.system,
    message: `HTTP ${String(response.status)} from ${safeUrl(url, deps)}`,
    ...(details === undefined ? {} : { details }),
  });
}

/** `ctx.http.json`: an answer that is not JSON is a `permanent` error, as in the core. */
async function requestJson(url: string, init: HttpInit | undefined, deps: HttpDeps): Promise<unknown> {
  const response = await request(url, init, deps);
  try {
    return await response.json();
  } catch (error) {
    throw new OrchError('permanent', `The answer of ${safeUrl(url, deps)} is not valid JSON`, { system: deps.system, cause: error });
  }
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

/** Renames a file. Windows refuses it for a short time while another write replaces the same file, so it is tried again. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (attempt > 10 || !['EPERM', 'EBUSY'].includes(errorCode(error) ?? '')) throw error;
      await delay(attempt * 10);
    }
  }
}

/** Writes a temp file in the same folder and renames it. The test version has no fsync. */
async function writeFileAtomic(path: string, data: string | Uint8Array, options?: { mode?: number }): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  // A random name, so two writes at the same time never share a temp file.
  const temp = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    await writeFile(temp, typeof data === 'string' ? data.replaceAll('\r\n', '\n').replaceAll('\r', '\n') : data, options?.mode === undefined ? {} : { mode: options.mode });
    await renameWithRetry(temp, path);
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
  const mask = (text: string): string => Object.values(secrets).filter((value) => value !== '').reduce((out, value) => out.replaceAll(value, '***'), text);
  const deps: HttpDeps = { clock, system, mask };
  return {
    logs,
    mode: options.mode ?? 'local',
    logger: makeLogger(logs),
    http: {
      request: (url, init) => request(url, init, deps),
      text: async (url, init) => (await request(url, init, deps)).text(),
      json: async <T>(url: string, init?: HttpInit) => (await requestJson(url, init, deps)) as T,
    },
    secrets: { get: (name) => Promise.resolve(secrets[name] === '' ? undefined : secrets[name]) },
    clock,
    mask,
    error: (kind, message, details) => new OrchError(kind, message, { system, ...(details === undefined ? {} : { details }) }),
    isOrchError,
    fs: { writeFileAtomic },
    records: { parseStoryRecord },
    exec,
    paths: {
      home,
      tmp: tmpdir(),
      expand: (path) => (path === '~' ? home : /^~[\\/]/.test(path) ? `${home}${path.slice(1)}` : path),
      hideHome: (text) => hideHome(text, home),
    },
    dataDir,
  };
}
