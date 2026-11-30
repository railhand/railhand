import { access, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { delimiter, join, posix, win32 } from 'node:path';

/** Checks that a path is a file. A test can replace it. */
export type IsFile = (path: string) => Promise<boolean>;

const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';

async function realIsFile(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
    if (process.platform !== 'win32') await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Reads a variable of an environment. On Windows the name is not case sensitive. */
export function envValue(env: Record<string, string | undefined>, name: string, platform: NodeJS.Platform): string | undefined {
  if (platform !== 'win32') return env[name];
  const key = Object.keys(env).find((entry) => entry.toUpperCase() === name.toUpperCase());
  return key === undefined ? undefined : env[key];
}

function candidatesOf(command: string, platform: NodeJS.Platform, pathext: string): string[] {
  if (platform !== 'win32') return [command];
  const extensions = pathext.split(';').filter((entry) => entry !== '');
  const lower = command.toLowerCase();
  if (extensions.some((extension) => lower.endsWith(extension.toLowerCase()))) return [command];
  return extensions.map((extension) => command + extension);
}

/**
 * Finds an executable file (AC-805.1). A command with a folder part is used as it is.
 * A bare name is searched in `PATH` of the given env, and then in the `PATH` of this process.
 * On Windows each extension of `PATHEXT` is tried, and a bare name without extension never matches.
 */
export async function resolveExecutable(
  command: string,
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
  isFile: IsFile = realIsFile,
): Promise<string | undefined> {
  const pathext = envValue(env, 'PATHEXT', platform) ?? DEFAULT_PATHEXT;
  const candidates = candidatesOf(command, platform, pathext);
  const folders = command.includes('/') || command.includes('\\') ? [undefined] : searchFolders(env, platform);
  for (const folder of folders) {
    for (const candidate of candidates) {
      const full = folder === undefined ? candidate : joinPath(folder, candidate, platform);
      if (await isFile(full)) return full;
    }
  }
  return undefined;
}

/** The folders of `PATH`: the env first, then this process when the env has no `PATH`. */
function searchFolders(env: Record<string, string | undefined>, platform: NodeJS.Platform): string[] {
  const pathText = envValue(env, 'PATH', platform) ?? process.env.PATH ?? '';
  const separator = platform === 'win32' ? ';' : delimiter;
  return pathText.split(separator).filter((entry) => entry !== '');
}

function joinPath(folder: string, name: string, platform: NodeJS.Platform): string {
  if (platform === process.platform) return join(folder, name);
  return (platform === 'win32' ? win32 : posix).join(folder, name);
}

const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

/** Escapes a program path for `cmd.exe`. */
export function escapeCmdCommand(command: string): string {
  return command.replace(CMD_META, '^$1');
}

/**
 * Escapes one argument for a `.cmd` or `.bat` file. First the argument is quoted for the
 * rules of the program (backslashes before a quote are doubled), then each `cmd.exe` special character gets `^`.
 */
export function escapeCmdArgument(argument: string): string {
  let text = argument.replace(/(\\*)"/g, '$1$1\\"');
  text = text.replace(/(\\*)$/, '$1$1');
  return `"${text}"`.replace(CMD_META, '^$1');
}

/** How to start a program with `spawn`. */
export interface SpawnPlan {
  file: string;
  args: string[];
  windowsVerbatimArguments: boolean;
}

/**
 * Makes the `spawn` call for a resolved program (AC-805.2). A `.cmd` or `.bat` file on Windows runs
 * through `cmd.exe /d /s /c "<line>"` with every argument escaped. Other programs start directly.
 * This stays `shell: false`, because `cmd.exe` is the program that `spawn` starts.
 */
export function buildSpawnPlan(
  file: string,
  args: string[],
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
): SpawnPlan {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return { file, args, windowsVerbatimArguments: false };
  const line = [escapeCmdCommand(file), ...args.map(escapeCmdArgument)].join(' ');
  return {
    file: envValue(env, 'ComSpec', platform) ?? 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    windowsVerbatimArguments: true,
  };
}
