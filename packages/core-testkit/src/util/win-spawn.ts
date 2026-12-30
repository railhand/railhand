import { spawn, type ChildProcess } from 'node:child_process';
import { statSync } from 'node:fs';
import { win32 } from 'node:path';

const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

function escapeCmdArgument(argument: string): string {
  let text = argument.replace(/(\\*)"/g, '$1$1\\"');
  text = text.replace(/(\\*)$/, '$1$1');
  return `"${text}"`.replace(CMD_META, '^$1');
}

function isFileSync(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Reads a variable of an env. On Windows the name is not case sensitive. */
function envOf(env: Record<string, string | undefined>, name: string): string | undefined {
  return Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1];
}

/**
 * On Windows `spawn` finds only `.exe` programs by a bare name. This looks for a bare name in `PATH` of the env (then of this process)
 * with the extensions of `PATHEXT`, as the `exec` of core-engine does, so a fake `cursor-agent.cmd` is found. A name with a folder part,
 * a name that is not found and other systems keep the command as it is.
 */
export function resolveTestCommand(command: string, env: Record<string, string | undefined>, platform: NodeJS.Platform = process.platform, isFile: (path: string) => boolean = isFileSync): string {
  if (platform !== 'win32' || /[\\/]/.test(command)) return command;
  const extensions = (envOf(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter((entry) => entry !== '');
  const known = extensions.some((extension) => command.toLowerCase().endsWith(extension.toLowerCase()));
  const names = known ? [command] : extensions.map((extension) => command + extension);
  for (const folder of (envOf(env, 'PATH') ?? process.env.PATH ?? '').split(';').filter((entry) => entry !== '')) {
    for (const name of names) if (isFile(win32.join(folder, name))) return win32.join(folder, name);
  }
  return command;
}

/** How to start a program with `spawn`. */
export interface TestSpawnPlan {
  file: string;
  args: string[];
  windowsVerbatimArguments: boolean;
}

/**
 * Node.js refuses to start a `.cmd` or `.bat` file directly on Windows (`spawn EINVAL`).
 * Such a file runs through `cmd.exe /d /s /c` with escaped arguments, as the `exec` of core-engine does.
 * Other programs and other systems start directly.
 */
export function testSpawnPlan(command: string, args: string[], env: Record<string, string | undefined>, platform: NodeJS.Platform = process.platform): TestSpawnPlan {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(command)) return { file: command, args, windowsVerbatimArguments: false };
  const line = [command.replace(CMD_META, '^$1'), ...args.map(escapeCmdArgument)].join(' ');
  // A call can give an env with only PATH. `cmd.exe` would not be found there, so the ComSpec of this process is the second choice.
  const comSpec = envOf(env, 'COMSPEC') ?? process.env.ComSpec;
  return { file: comSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], windowsVerbatimArguments: true };
}

/** Time between the polite stop and the hard stop on macOS and Linux. */
const KILL_GRACE_MS = 500;

/** Sends a signal to the process group that `pid` leads. Returns false when there is no such group. */
function signalGroup(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stops a child and its children. On Windows `child.kill()` would leave the program that `cmd.exe` started.
 * On macOS and Linux a child that was started with `detached: true` leads a process group. The group gets `SIGTERM`,
 * and `SIGKILL` a short time later, so a grandchild or a program that ignores `SIGTERM` also ends.
 * A child that leads no group only gets `child.kill()`.
 */
export function killTestChild(child: ChildProcess): void {
  const pid = child.pid;
  if (process.platform === 'win32' && pid !== undefined) {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => undefined);
    return;
  }
  if (pid !== undefined && signalGroup(pid, 'SIGTERM')) {
    setTimeout(() => signalGroup(pid, 'SIGKILL'), KILL_GRACE_MS);
    return;
  }
  child.kill();
}
