import { spawnSync } from 'node:child_process';
import type { ExecResult } from '@railhand/core-api';
import type { ExecFn } from '../../src/plugins/add.ts';

export interface Call {
  command: string;
  args: string[];
  cwd?: string | undefined;
}

/** `tar` runs for real. Every other program is recorded and answered by `answer`. */
export function fakeExec(calls: Call[], answer: (call: Call) => Partial<ExecResult> = () => ({})): ExecFn {
  return (command, args, options) => {
    calls.push({ command, args, cwd: options?.cwd });
    if (command === 'tar') {
      const run = spawnSync('tar', args, { encoding: 'utf8', cwd: options?.cwd });
      return Promise.resolve({ exitCode: run.status ?? 1, stdout: run.stdout, stderr: run.stderr, timedOut: false });
    }
    return Promise.resolve({ exitCode: 0, stdout: '', stderr: '', timedOut: false, ...answer({ command, args, cwd: options?.cwd }) });
  };
}

export function makeIo(): { io: { out(text: string): void; err(text: string): void }; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { out: (text) => out.push(text), err: (text) => err.push(text) }, out, err };
}
