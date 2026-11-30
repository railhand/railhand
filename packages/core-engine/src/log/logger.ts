import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Clock, ModuleLogger } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import type { Masker } from './mask.ts';
import { maskValue } from './mask.ts';

/** The levels of a log line, from the lowest to the highest. */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

/** The JSON logger of the core. It is also the logger of a module (`ModuleLogger`). */
export interface Logger extends ModuleLogger {
  /** A logger with more fields on every line. */
  child(fields: Record<string, unknown>): Logger;
}

/** Options of `createLogger`. */
export interface LoggerOptions {
  clock: Clock;
  masker: Masker;
  /** The log file. The folder is made when it is missing. */
  file?: string;
  /** Where each line goes. Default: standard output. `false` turns it off. */
  stdout?: false | ((line: string) => void);
  /** The lowest level that is written. Default `info`. */
  level?: LogLevel;
  /** Fields on every line. */
  fields?: Record<string, unknown>;
}

function plain(value: unknown): unknown {
  if (value instanceof Error) {
    const extra = value as Error & { kind?: unknown; system?: unknown };
    return {
      name: value.name,
      message: value.message,
      ...(typeof extra.kind === 'string' ? { kind: extra.kind } : {}),
      ...(typeof extra.system === 'string' ? { system: extra.system } : {}),
    };
  }
  if (Array.isArray(value)) return value.map(plain);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
  }
  return value;
}

/** Makes one masked JSON line (without the line end). Every string passes through the masker (AC-804.3). */
export function formatLine(record: Record<string, unknown>, masker: Masker): string {
  return JSON.stringify(maskValue(plain(record), masker));
}

function writeToFile(file: string, line: string, state: { folderMade: boolean }): void {
  try {
    if (!state.folderMade) {
      mkdirSync(dirname(file), { recursive: true });
      state.folderMade = true;
    }
    appendFileSync(file, line + '\n');
  } catch (error) {
    process.stderr.write(`railhand: cannot write the log file ${file}: ${errorMessage(error)}\n`);
  }
}

/**
 * Makes the JSON logger (AC-804.1). Each line has `time`, `level`, `msg` and the context fields.
 * The line goes to standard output and to the log file. The file is written at once (a crash loses nothing).
 */
export function createLogger(options: LoggerOptions): Logger {
  const minimum = LEVEL_ORDER[options.level ?? 'info'];
  const state = { folderMade: false };
  const write = (level: LogLevel, msg: string, fields?: Record<string, unknown>): void => {
    if (LEVEL_ORDER[level] < minimum) return;
    const time = options.clock.now().toISOString();
    const ordered = { ...options.fields, ...fields, time, level, msg };
    const first = { time, level, msg };
    const line = formatLine({ ...first, ...ordered }, options.masker);
    if (options.stdout !== false) (options.stdout ?? ((text: string) => process.stdout.write(text)))(line + '\n');
    if (options.file !== undefined) writeToFile(options.file, line, state);
  };
  return {
    debug: (msg, fields) => { write('debug', msg, fields); },
    info: (msg, fields) => { write('info', msg, fields); },
    warn: (msg, fields) => { write('warn', msg, fields); },
    error: (msg, fields) => { write('error', msg, fields); },
    child: (fields) => createLogger({ ...options, fields: { ...options.fields, ...fields } }),
  };
}
