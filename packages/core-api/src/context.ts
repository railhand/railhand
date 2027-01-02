import type { ErrorKind, RunMode } from './domain.ts';
import type { OrchError } from './errors.ts';
import type { LocalModelRef } from './local-model.ts';
import type { StoryRecord } from './records.ts';

/** The JSON logger of a module. It masks secrets (FR-804). */
export interface ModuleLogger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

/** Options of an HTTP call. The core adds a timeout of 30 s and retries `transient` errors 3 times. */
export interface HttpInit extends RequestInit {
  /** Replaces the default timeout of 30 s. */
  timeoutMs?: number;
  /** How often the core retries a `transient` error. Default 3. `0` means no retry, for a POST that is not idempotent. */
  retries?: number;
}

/** HTTP helpers. All three throw an `OrchError` for an error answer. */
export interface ModuleHttp {
  /** Sends the request and parses the JSON answer. */
  json<T = unknown>(url: string, init?: HttpInit): Promise<T>;
  /** Sends the request and returns the answer text. */
  text(url: string, init?: HttpInit): Promise<string>;
  /** Sends the request and returns the `Response`, for binary uploads and downloads. */
  request(url: string, init?: HttpInit): Promise<Response>;
}

/** Reads secrets. A secret is an environment variable or an entry of the keychain. */
export interface ModuleSecrets {
  /** Returns `undefined` when the variable or the entry is missing or empty. */
  get(name: string): Promise<string | undefined>;
}

/** The clock. Logic never uses `Date.now()` or `setTimeout` (D-21). */
export interface Clock {
  now(): Date;
  /** Waits `ms` milliseconds. The promise rejects when the signal aborts. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

/** Options of `exec`. */
export interface ExecOptions {
  cwd?: string;
  /** The full environment of the process. The helper never adds `process.env`. */
  env?: Record<string, string>;
  /** Text for the standard input. */
  input?: string;
  timeoutMs?: number;
  /**
   * Stops the program when it writes nothing to stdout or stderr for this many milliseconds.
   * The helper stops the whole process tree, as for a timeout, and sets `stalled` in the result.
   */
  stallMs?: number;
  /**
   * Asked when the stall time ends. While it returns true the program is not stopped and the stall time starts again, for example
   * while the program runs a command of its own that prints nothing. `timeoutMs` still applies.
   */
  stallPaused?: () => boolean;
  /** On abort or timeout the helper stops the whole process tree. */
  signal?: AbortSignal;
  /** Called for each complete output line. */
  onLine?(line: string, stream: 'stdout' | 'stderr'): void;
}

/** The result of `exec`. */
export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** True when the program was stopped because of `stallMs`. */
  stalled?: boolean;
}

/** Folders and path helpers. */
export interface ModulePaths {
  home: string;
  tmp: string;
  /** Turns `~` into the home folder and `/` into the separator of the system. */
  expand(path: string): string;
  /** Writes the home folder in `text` as `~`, for a text that goes to another system. A URL stays as it is. */
  hideHome(text: string): string;
}

/** File helpers. */
export interface ModuleFs {
  /**
   * Writes a file so that a reader sees the old or the new content, never a part of it.
   * It writes a temp file in the same folder, flushes it and renames it (with a retry on Windows).
   * The folder is made when it is missing. Text is written as UTF-8 with LF, bytes as they are.
   * `mode` is the file mode of the new file, for example `0o600` for a token.
   */
  writeFileAtomic(path: string, data: string | Uint8Array, options?: { mode?: number }): Promise<void>;
}

/**
 * Everything a module may use from the core. A module gets logger, HTTP, secrets, clock,
 * error creation, process helper and its data folder only through this object (FR-108).
 */
export interface ModuleContext {
  mode: RunMode;
  logger: ModuleLogger;
  http: ModuleHttp;
  secrets: ModuleSecrets;
  clock: Clock;
  /**
   * Hides secrets in a text, as the log does (FR-804). A module calls it before it cuts a text that can hold a secret (AC-804.5),
   * because a part of a secret is not found any more. Optional, so code for the earlier contract still compiles (D-46).
   */
  mask?(text: string): string;
  /**
   * The folder of a loaded plugin of the kind `best-practices-pack` with this package name, also one of `plugins.dir`
   * (AC-1401.8). `undefined` for every other name. Optional, so code for the earlier contract still compiles (D-161).
   */
  bestPracticesPackDir?(packageName: string): string | undefined;
  /** Makes an `OrchError` with the ID of the module as its system. */
  error(kind: ErrorKind, message: string, details?: Record<string, unknown>): OrchError;
  /** True for an `OrchError`, also for one made by another copy of `core-api`. */
  isOrchError(value: unknown): value is OrchError;
  fs: ModuleFs;
  records: {
    /** Checks a story record (FR-109). The result is an `Error` when the record is not valid. */
    parseStoryRecord(json: unknown): StoryRecord | OrchError;
  };
  /** Runs a program with an argument list and without a shell (FR-805). */
  exec(command: string, args: string[], options?: ExecOptions): Promise<ExecResult>;
  paths: ModulePaths;
  /** The private folder `<workDir>/modules/<id>/`. It exists. */
  dataDir: string;
  /** The local server of the config block `localModel`. Set only for the module that `modules.agent` names. */
  localModel?: LocalModelRef;
}
