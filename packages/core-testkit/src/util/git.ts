import { spawn } from 'node:child_process';
import { OrchError } from '@railhand/core-api';

/** The null device as `git` reads it: `os.devNull` is `\\.\nul` on Windows, and Git for Windows refuses that path. */
export const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';

/** Options of `runGit`. */
export interface GitOptions {
  cwd?: string;
  /** Text for the standard input. */
  input?: string;
}

function gitEnv(): Record<string, string> {
  const env: Record<string, string> = {
    GIT_CONFIG_GLOBAL: NULL_DEVICE,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Test Author',
    GIT_AUTHOR_EMAIL: 'author@yourcompany.example',
    GIT_COMMITTER_NAME: 'Test Author',
    GIT_COMMITTER_EMAIL: 'author@yourcompany.example',
  };
  for (const name of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR']) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/**
 * Runs `git` with an argument list and no shell. Returns the standard output.
 * A failure throws an `OrchError` of kind `permanent` with the error text of `git`.
 */
export function runGit(args: string[], options: GitOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd: options.cwd, env: gitEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', (error) => {
      reject(new OrchError('permanent', `Cannot start git: ${error.message}`, { system: 'testkit', cause: error }));
    });
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(out).toString('utf8'));
      else {
        const text = Buffer.concat(err).toString('utf8').trim();
        reject(new OrchError('permanent', `git ${args.join(' ')} failed (exit ${String(code)}): ${text}`, { system: 'testkit' }));
      }
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.input ?? '');
  });
}
