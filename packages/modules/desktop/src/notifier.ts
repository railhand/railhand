import type { ExecResult, ModuleContext, Notification, Notifier } from '@railhand/core-api';
import { notifyCommand, probeCommand, type Command, type DesktopText } from './commands.ts';

const EXEC_TIMEOUT_MS = 10_000;

/** Options of `createDesktopNotifier`. */
export interface DesktopNotifierOptions {
  ctx: ModuleContext;
  /** Default `process.platform`. A system other than macOS and Windows uses `notify-send`. */
  platform?: NodeJS.Platform;
  /** The environment that the allowed variables are taken from. Default: `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
}

/** The result of the tool probe of `check()`. */
export interface ProbeResult {
  available: boolean;
  /** The program that was tried. */
  command: string;
}

/** Replaces control characters, such as line breaks, with a space. */
function singleLine(text: string): string {
  let result = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    result += code < 0x20 || (code >= 0x7f && code <= 0x9f) ? ' ' : char;
  }
  return result;
}

/** The title and the text of AC-1602.1. A text never starts with a dash, so no program reads it as an option. */
export function desktopText(n: Notification): DesktopText {
  const key = n.storyKey ?? n.projectKey ?? n.kind;
  const text = singleLine(`${n.title}: ${n.action}`);
  return { title: `railhand ${singleLine(key)}`, text: text.startsWith('-') ? ` ${text}` : text };
}

/** The variables that the notification programs need. No token or other secret goes to them. */
const ALLOWED_ENV = ['PATH', 'HOME', 'DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'SystemRoot', 'USERPROFILE', 'LANG', 'WAYLAND_DISPLAY'];

function allowedEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const copy: Record<string, string> = {};
  for (const name of ALLOWED_ENV) {
    const value = env[name];
    if (value !== undefined) copy[name] = value;
  }
  return copy;
}

/** The desktop notifier (FR-1602). It runs a program of the system through `ctx.exec`. */
export class DesktopNotifier implements Notifier {
  readonly id = 'desktop';
  private readonly ctx: ModuleContext;
  private readonly platform: NodeJS.Platform;
  private readonly env: Record<string, string>;

  constructor(options: DesktopNotifierOptions) {
    this.ctx = options.ctx;
    this.platform = options.platform ?? process.platform;
    this.env = allowedEnv(options.env ?? process.env);
  }

  /** Shows the notification. It rejects when the program is missing or fails, so the dispatcher logs a warning. */
  async notify(n: Notification): Promise<void> {
    const command = notifyCommand(this.platform, desktopText(n));
    const result = await this.run(command);
    if (result.timedOut) throw this.ctx.error('transient', `${command.command} timed out`);
    if (result.exitCode !== 0) {
      throw this.ctx.error('unknown', `${command.command} exited with code ${String(result.exitCode)}: ${result.stderr.trim()}`);
    }
  }

  /** Runs the probe command of the system. It shows no notification and never throws. */
  async probe(): Promise<ProbeResult> {
    const command = probeCommand(this.platform);
    try {
      const result = await this.run(command);
      return { available: result.exitCode === 0 && !result.timedOut, command: command.command };
    } catch {
      return { available: false, command: command.command };
    }
  }

  private run(command: Command): Promise<ExecResult> {
    return this.ctx.exec(command.command, command.args, {
      env: { ...this.env, ...command.extraEnv },
      timeoutMs: EXEC_TIMEOUT_MS,
    });
  }
}

/** Makes the desktop notifier. */
export function createDesktopNotifier(options: DesktopNotifierOptions): DesktopNotifier {
  return new DesktopNotifier(options);
}
