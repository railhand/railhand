import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_VERSION = '1.1.3';
export const FIXTURES = join(HERE, '..', 'fixtures', FIXTURE_VERSION);

/** What the fake binary does. */
export interface FakeCopilotOptions {
  /** A fixture file name below `test/fixtures/<version>/`, or an absolute path. */
  fixture?: string;
  /** The text that `--version` prints. */
  version?: string;
  exitCode?: number;
  /** Written as `result.json` into the `--add-dir` folder. */
  resultJson?: unknown;
  /** The fake writes its arguments, stdin, cwd and environment as JSON to this file. */
  dumpTo?: string;
  stderr?: string;
  /** Keep the process alive after the output, so a test can stop it. */
  hang?: boolean;
}

export interface FakeCopilot {
  /** The absolute path of the binary (`copilot` or `copilot.cmd`). */
  command: string;
  /** Replaces the behavior for the next runs. */
  configure(options: FakeCopilotOptions): Promise<void>;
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

/** Installs a fake `copilot` binary in `dir`. On Windows it is a `.cmd` file, so the `.cmd` rules are used. */
export async function installFakeCopilot(dir: string, options: FakeCopilotOptions = {}): Promise<FakeCopilot> {
  await mkdir(dir, { recursive: true });
  const script = join(HERE, 'fake-cli.mjs');
  const configure = async (next: FakeCopilotOptions): Promise<void> => {
    const fixture = next.fixture === undefined ? undefined : next.fixture.includes('/') || next.fixture.includes('\\') ? next.fixture : join(FIXTURES, next.fixture);
    await writeFile(join(dir, 'config.json'), JSON.stringify({ ...next, ...(fixture === undefined ? {} : { fixture }) }));
  };
  await configure(options);
  let command: string;
  if (process.platform === 'win32') {
    await copyFile(script, join(dir, 'fake-cli.mjs'));
    command = join(dir, 'copilot.cmd');
    await writeFile(command, `@"${process.execPath}" "%~dp0fake-cli.mjs" %*\r\n`);
  } else {
    command = join(dir, 'copilot');
    await writeFile(command, `#!${process.execPath}\n${await readFile(script, 'utf8')}`);
    await chmod(command, 0o755);
  }
  return { command, configure };
}
