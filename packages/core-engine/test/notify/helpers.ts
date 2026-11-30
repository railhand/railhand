import type { ModuleLogger } from '@railhand/core-api';
import type { ConsoleNotifierOptions } from '../../src/notify/console.ts';

/** One logger call that a test logger got. */
export interface LoggedLine {
  level: 'debug' | 'info' | 'warn' | 'error';
  msg: string;
  fields?: Record<string, unknown>;
}

/** A fake output stream. `text()` is everything that was written. */
export interface FakeStdout {
  isTTY: boolean;
  chunks: string[];
  write(text: string): boolean;
  text(): string;
}

export function fakeStdout(isTTY: boolean): FakeStdout {
  const chunks: string[] = [];
  return {
    isTTY,
    chunks,
    write(text: string): boolean {
      chunks.push(text);
      return true;
    },
    text: () => chunks.join(''),
  };
}

/** A logger that records its lines. */
export interface RecordingLogger extends ModuleLogger {
  lines: LoggedLine[];
}

export function recordingLogger(): RecordingLogger {
  const lines: LoggedLine[] = [];
  const log =
    (level: LoggedLine['level']) =>
    (msg: string, fields?: Record<string, unknown>): void => {
      lines.push({ level, msg, ...(fields === undefined ? {} : { fields }) });
    };
  return { lines, debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
}

/** Options for `createConsoleNotifier` with a fake stream and a recording logger. */
export interface TestConsoleOptions extends ConsoleNotifierOptions {
  stdout: FakeStdout;
  logger: RecordingLogger;
}

export function consoleOptions(overrides: Partial<TestConsoleOptions> = {}): TestConsoleOptions {
  return {
    mode: 'local',
    env: {},
    terminalSignals: true,
    ...overrides,
    stdout: overrides.stdout ?? fakeStdout(true),
    logger: overrides.logger ?? recordingLogger(),
  };
}

/** The one line that a logger got. The test fails when there is not exactly one. */
export function onlyLine(logger: RecordingLogger, level?: LoggedLine['level']): LoggedLine {
  const lines = level === undefined ? logger.lines : logger.lines.filter((line) => line.level === level);
  if (lines.length !== 1 || lines[0] === undefined) throw new Error(`Expected one log line, got ${String(lines.length)}`);
  return lines[0];
}
