import { homedir, tmpdir } from 'node:os';
import type { CommandIo } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import { exec } from '../platform/exec.ts';
import { Masker } from '../log/mask.ts';
import { realClock } from '../platform/clock.ts';
import { prepareStart } from '../plugins/start.ts';
import type { PreparedStart } from '../plugins/start.ts';
import type { Result } from '../config/types.ts';
import { findCommand, helpLines } from './commands.ts';
import type { CliContext, CliOptions } from './context.ts';
import { maskedIo } from './masked-io.ts';
import { isModuleCommand, moduleCommandNames, runModuleCommand } from './module-command.ts';
import { parseCli } from './options.ts';
import type { ParsedCli } from './options.ts';
import { exitCodeOf } from './runtime.ts';
import { asksVersion, railhandVersion } from './version.ts';

const defaultIo: CommandIo = {
  out: (text) => void process.stdout.write(`${text}\n`),
  err: (text) => void process.stderr.write(`${text}\n`),
};

function makeContext(argv: string[], parsed: ParsedCli, options: CliOptions): CliContext {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  let memo: Promise<Result<PreparedStart, string[]>> | undefined;
  const prepare = (): Promise<Result<PreparedStart, string[]>> => {
    memo ??= prepareStart({
      args: argv,
      env,
      platform,
      home,
      ...(options.distributionDir === undefined ? {} : { distributionDir: options.distributionDir }),
      ...(options.files === undefined ? {} : { files: options.files }),
    });
    return memo;
  };
  const masker = new Masker();
  return {
    ...options,
    flags: parsed.flags,
    argv,
    masker,
    io: maskedIo(options.io ?? defaultIo, masker),
    env,
    platform,
    home,
    clock: options.clock ?? realClock,
    pid: options.pid ?? process.pid,
    exec: options.exec ?? exec,
    tmpDir: options.tmpDir ?? tmpdir(),
    proc: options.proc ?? process,
    prepare,
  };
}

/** Only `run-once` can run without writes. Any other command with `--dry-run` would write for real, so it stops (AC-301.3). */
function refuseDryRun(io: CommandIo, command: string): number {
  io.err(`${command} does not support --dry-run. Use run-once --dry-run`);
  return 2;
}

/** Only `serve` has a setup mode (AC-815.2). Any other command with `--setup` stops. */
function refuseSetup(io: CommandIo): number {
  io.err('--setup is only for serve');
  io.err('Usage: railhand serve [--setup]');
  return 2;
}

/** The exit code of a flag that the command does not support, or `undefined` when the flags fit the command. */
function flagRefusal(io: CommandIo, flags: ParsedCli['flags'], command: string): number | undefined {
  if (flags.setup && command !== 'serve') return refuseSetup(io);
  if (flags.dryRun && command !== 'run-once') return refuseDryRun(io, command);
  return undefined;
}

async function printHelp(ctx: CliContext, write: (text: string) => void): Promise<void> {
  const prepared = await ctx.prepare();
  const commands = prepared.ok ? moduleCommandNames(prepared.value.registry) : [];
  for (const line of helpLines(commands)) write(line);
}

/** Finds the command of the words and runs it. A command of a module comes after the table. */
async function route(ctx: CliContext, io: CommandIo, parsed: ParsedCli): Promise<number> {
  const words = parsed.positionals;
  const found = findCommand(words);
  if (found !== undefined) {
    const refused = flagRefusal(io, parsed.flags, found.spec.name);
    if (refused !== undefined) return refused;
    if (found.spec.args !== undefined && found.rest.length !== found.spec.args) {
      io.err(`Usage: railhand ${found.spec.usage}`);
      return 2;
    }
    return await found.spec.run(ctx, found.rest);
  }
  const prepared = words.length === 0 ? undefined : await ctx.prepare();
  if (prepared?.ok === true && isModuleCommand(prepared.value.registry, words)) {
    const refused = flagRefusal(io, parsed.flags, words.join(' '));
    if (refused !== undefined) return refused;
    return await runModuleCommand(ctx, prepared.value.registry, words);
  }
  if (parsed.flags.setup) return refuseSetup(io);
  if (prepared?.ok === false) for (const line of prepared.error) io.err(line);
  io.err(words.length === 0 ? 'No command given.' : `Unknown command "${words.join(' ')}".`);
  await printHelp(ctx, (text) => { io.err(text); });
  return 2;
}

/**
 * The entry of the CLI (FR-801). `bin.js` of the distribution calls `main(process.argv.slice(2), { distributionDir })` (AC-1001.1).
 * It returns the exit code: 0 success, 1 a check or the command failed, 2 usage or config error, 130 stopped by SIGINT (AC-801.2).
 * Tests give `io`, `clock`, `env` and the other options of `CliOptions`.
 */
export async function main(argv: string[], options: CliOptions = {}): Promise<number> {
  if (asksVersion(argv)) {
    (options.io ?? defaultIo).out(railhandVersion(options.distributionDir));
    return 0;
  }
  const parsed = parseCli(argv);
  if (!parsed.ok) {
    (options.io ?? defaultIo).err(`${parsed.message}. Run railhand --help for the usage.`);
    return 2;
  }
  const ctx = makeContext(argv, parsed.value, options);
  const { io } = ctx;
  try {
    if (parsed.value.flags.help) {
      await printHelp(ctx, (text) => { io.out(text); });
      return 0;
    }
    return await route(ctx, io, parsed.value);
  } catch (error) {
    io.err(errorMessage(error));
    return exitCodeOf(error);
  }
}

/** The `bin` entry: runs `main` and sets `process.exitCode`, so open handles can close and the process ends by itself. */
export async function runMain(argv: string[], options: CliOptions = {}): Promise<void> {
  process.exitCode = await main(argv, options);
}
