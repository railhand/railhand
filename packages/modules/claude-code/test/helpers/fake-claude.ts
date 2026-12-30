import { chmod, copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_VERSION = '2.1.0';
export const FIXTURES = join(HERE, '..', 'fixtures', FIXTURE_VERSION);

/** What the fake binary does. */
export interface FakeClaudeOptions {
  /** A fixture file name below `test/fixtures/<version>/`, or an absolute path. */
  fixture?: string;
  /** The text that `--version` prints. */
  version?: string;
  /** The exit code of `--version`. */
  versionExitCode?: number;
  exitCode?: number;
  /** Written as `result.json` into the `--add-dir` folder. */
  resultJson?: unknown;
  /** The fake writes its arguments, stdin, cwd and environment as JSON to this file. */
  dumpTo?: string;
  stderr?: string;
  /** Flags that the fake does not know. A probe `-p <flag>` of `check()` for one of them prints "unknown option". */
  unknownFlags?: string[];
  /** The fake appends the flag of each probe `-p <flag>` to this file. */
  probesTo?: string;
  /** Keep the process alive after the output, so a test can stop it. */
  hang?: boolean;
}

export interface FakeClaude {
  /** The absolute path of the binary (`claude` or `claude.cmd`). */
  command: string;
  /** Replaces the behavior for the next runs. */
  configure(options: FakeClaudeOptions): Promise<void>;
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

/** Installs a fake `claude` binary in `dir`. On Windows it is a `.cmd` file, so the `.cmd` rules are used. */
export async function installFakeClaude(dir: string, options: FakeClaudeOptions = {}): Promise<FakeClaude> {
  await mkdir(dir, { recursive: true });
  const script = join(HERE, 'fake-cli.mjs');
  const configure = async (next: FakeClaudeOptions): Promise<void> => {
    const fixture = next.fixture === undefined ? undefined : next.fixture.includes('/') || next.fixture.includes('\\') ? next.fixture : join(FIXTURES, next.fixture);
    await writeFile(join(dir, 'config.json'), JSON.stringify({ ...next, ...(fixture === undefined ? {} : { fixture }) }));
  };
  await configure(options);
  let command: string;
  // Node.js hands NODE_V8_COVERAGE to every child. The runner stops a fake that has printed its last line, so the fake can be
  // killed while it writes its own coverage file. The wrappers remove the variable, so no half-written file can remain.
  await copyFile(script, join(dir, 'fake-cli.mjs'));
  if (process.platform === 'win32') {
    command = join(dir, 'claude.cmd');
    await writeFile(command, `@set NODE_V8_COVERAGE=\r\n@"${process.execPath}" "%~dp0fake-cli.mjs" %*\r\n`);
  } else {
    command = join(dir, 'claude');
    await writeFile(command, `#!/bin/sh\nunset NODE_V8_COVERAGE\nexec "${process.execPath}" "\${0%/*}/fake-cli.mjs" "$@"\n`);
    await chmod(command, 0o755);
  }
  return { command, configure };
}
