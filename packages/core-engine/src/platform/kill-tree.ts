import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { OrchError, errorCode } from '@railhand/core-api';

/** Parts of `killTree` that a test can replace. */
export interface KillTreeOptions {
  platform?: NodeJS.Platform;
  /** Time between the polite stop and the hard stop on macOS and Linux. Default 2000 ms. */
  graceMs?: number;
  /** Runs `taskkill` with these arguments (Windows). */
  taskkill?: (args: string[]) => Promise<void>;
}

function runTaskkill(args: string[]): Promise<void> {
  const root = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows';
  const env: Record<string, string> = { SystemRoot: root };
  return new Promise((resolve) => {
    const child = spawn(join(root, 'System32', 'taskkill.exe'), args, { env, stdio: 'ignore', windowsHide: true });
    child.on('error', () => { resolve(); });
    child.on('close', () => { resolve(); });
  });
}

function groupExists(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) === 'EPERM';
  }
}

function signalGroup(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stops a process and all its children (AC-805.3).
 * macOS and Linux: the process must be a group leader (started with `detached: true`).
 * The group gets `SIGTERM`, and `SIGKILL` after the grace time. Windows: `taskkill /T /F /PID <pid>`.
 * A process that is already gone is not an error.
 */
export async function killTree(pid: number, options: KillTreeOptions = {}): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 1) {
    throw new OrchError('permanent', `killTree needs a process ID above 1, got ${String(pid)}`, { system: 'platform' });
  }
  if ((options.platform ?? process.platform) === 'win32') {
    await (options.taskkill ?? runTaskkill)(['/T', '/F', '/PID', String(pid)]);
    return;
  }
  if (!signalGroup(pid, 'SIGTERM')) return;
  const end = Date.now() + (options.graceMs ?? 2000);
  while (groupExists(pid) && Date.now() < end) await delay(25);
  if (groupExists(pid)) signalGroup(pid, 'SIGKILL');
}
