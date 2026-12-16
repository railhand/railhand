import type { CommandIo, ModuleContext } from '@railhand/core-api';
import type { Clock } from '@railhand/core-api';
import type { FileReader, Result } from '../config/types.ts';
import type { OrchestratorOptions } from '../engine/options.ts';
import type { CrashProcess } from '../lead/crash.ts';
import type { Masker } from '../log/mask.ts';
import type { OutputStream } from '../notify/console.ts';
import type { PreparedStart } from '../plugins/start.ts';
import type { SignalSource } from '../serve/loop.ts';
import type { IsAlive } from '../work/lock.ts';
import type { CliFlags } from './options.ts';

/** The part of `process` that the CLI uses: signals and the crash handlers. */
export type CliProcess = SignalSource & CrashProcess;

/** What the caller of `main` can set. The `bin` of the distribution only gives `distributionDir` (AC-1001.1). Tests give the rest. */
export interface CliOptions {
  /** The folder of the distribution package (AC-1001.1). */
  distributionDir?: string;
  io?: CommandIo;
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  home?: string;
  clock?: Clock;
  pid?: number;
  isAlive?: IsAlive;
  exec?: ModuleContext['exec'];
  tmpDir?: string;
  proc?: CliProcess;
  /** Where the console notifier writes. */
  stdout?: OutputStream;
  files?: FileReader;
  /** Replaces parts of the orchestrator options (test seam): `adapters`, `services`, `advisor`, `promptStore`, `locator`. */
  orchestrator?: Partial<OrchestratorOptions>;
}

/** Everything that a command handler needs. */
export interface CliContext {
  flags: CliFlags;
  argv: string[];
  /** Everything that a command prints goes through `masker`, so a secret never reaches the terminal (FR-804). */
  io: CommandIo;
  /** The one masker of the process. The modules, the logger and `io` share it. */
  masker: Masker;
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  home: string;
  clock: Clock;
  pid: number;
  isAlive?: IsAlive;
  distributionDir?: string;
  exec: ModuleContext['exec'];
  tmpDir: string;
  proc: CliProcess;
  stdout?: OutputStream;
  files?: FileReader;
  orchestrator?: Partial<OrchestratorOptions>;
  /** Loads the config, the plugins and the registry once (AC-202.4). */
  prepare(): Promise<Result<PreparedStart, string[]>>;
}

/** A command handler. `args` are the words after the command name. It returns the exit code. */
export type Handler = (ctx: CliContext, args: string[]) => Promise<number>;
