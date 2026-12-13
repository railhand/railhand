import { chmod, copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_VERSION = '2025.10.02-handwritten';
export const FIXTURES = join(HERE, '..', 'fixtures', FIXTURE_VERSION);

/** What the fake binary does. */
export interface FakeCursorOptions {
  /** The program name. `agent` (default) or `cursor-agent`. */
  name?: string;
  /** A fixture file name below `test/fixtures/<version>/`, or an absolute path. */
  fixture?: string;
  /** The text that `--version` prints. */
  version?: string;
  /** The exit code of `--version`. */
  versionExitCode?: number;
  exitCode?: number;
  /** Written as `result.json` into `resultDir`. */
  resultJson?: unknown;
  resultDir?: string;
  /** The fake writes its arguments, stdin, cwd and environment as JSON to this file. */
  dumpTo?: string;
  stderr?: string;
  /** Flags that `--help` of the fake does not list. */
  helpWithout?: string[];
  /** Keep the process alive after the output, so a test can stop it. */
  hang?: boolean;
}

export interface FakeCursor {
  /** The absolute path of the binary. */
  command: string;
  /** Replaces the behavior for the next runs. */
  configure(options: FakeCursorOptions): Promise<void>;
}

/** The environment that a test gives to a run. It has no secret, only what a process needs to start. */
export function baseEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of ['PATH', 'SystemRoot', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP']) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/** Installs a fake Cursor CLI binary in `dir`. On Windows it is a `.cmd` file, so the `.cmd` rules are used. */
export async function installFakeCursor(dir: string, options: FakeCursorOptions = {}): Promise<FakeCursor> {
  await mkdir(dir, { recursive: true });
  const script = join(HERE, 'fake-cli.mjs');
  const name = options.name ?? 'agent';
  const configure = async (next: FakeCursorOptions): Promise<void> => {
    const fixture = next.fixture === undefined ? undefined : next.fixture.includes('/') || next.fixture.includes('\\') ? next.fixture : join(FIXTURES, next.fixture);
    await writeFile(join(dir, 'config.json'), JSON.stringify({ ...next, ...(fixture === undefined ? {} : { fixture }) }));
  };
  await configure(options);
  // Node.js hands NODE_V8_COVERAGE to every child. The runner may stop a fake while it writes its own coverage file.
  // The wrappers remove the variable, so no half-written coverage file can remain.
  await copyFile(script, join(dir, 'fake-cli.mjs'));
  let command: string;
  if (process.platform === 'win32') {
    command = join(dir, `${name}.cmd`);
    await writeFile(command, `@set NODE_V8_COVERAGE=\r\n@"${process.execPath}" "%~dp0fake-cli.mjs" %*\r\n`);
  } else {
    command = join(dir, name);
    await writeFile(command, `#!/bin/sh\nunset NODE_V8_COVERAGE\nexec "${process.execPath}" "\${0%/*}/fake-cli.mjs" "$@"\n`);
    await chmod(command, 0o755);
  }
  return { command, configure };
}
