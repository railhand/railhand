import type { Handler } from './context.ts';
import { bestPracticesHandler, configHandler, doctorHandler, healthHandler, knowledgeHandler, leadHandler, pluginHandler } from './read-commands.ts';
import { queuedHandler } from './queue-commands.ts';
import { cleanupHandler, cleanupUnpackHandler } from './cleanup-command.ts';
import { runOnceHandler, serveHandler } from './run-commands.ts';

/** One command of the table in cli-and-platform section 3.1. */
export interface CommandSpec {
  /** One or two words, for example `serve` or `knowledge show`. */
  name: string;
  usage: string;
  /** The number of words after the name. Not set when the number can differ (`knowledge show [<repo>]`). */
  args?: number;
  summary: string;
  run: Handler;
}

/**
 * All commands of FR-801 (section 3.1). `--help` prints this table. A new command adds one line here.
 * `web` start and stop belong to `serve` (T-38), not to a command.
 */
export const COMMANDS: readonly CommandSpec[] = [
  { name: 'serve', usage: 'serve [--setup]', args: 0, summary: 'Poller, Team Lead ticks, web UI when installed (--setup: only the web page)', run: serveHandler },
  { name: 'run-once', usage: 'run-once [--issue KEY] [--dry-run] [--list-due [--json]] [--fresh-work-dir]', args: 0, summary: 'One pass, then exit', run: runOnceHandler },
  { name: 'check', usage: 'check', args: 0, summary: 'Poll at once', run: queuedHandler('check') },
  { name: 'start', usage: 'start <file | key>', args: 1, summary: 'Start a story', run: queuedHandler('start') },
  { name: 'review', usage: 'review <pr-url>', args: 1, summary: 'Start a review request of a pull request', run: queuedHandler('review') },
  { name: 'resume', usage: 'resume <key> [--issue KEY]', args: 1, summary: 'Resume a blocked story or part', run: queuedHandler('resume') },
  { name: 'cancel', usage: 'cancel <key> [--issue KEY]', args: 1, summary: 'Cancel a story or part', run: queuedHandler('cancel') },
  { name: 'cleanup', usage: 'cleanup [<key>]', summary: 'Delete the agent logs and compress the files of finished stories', run: cleanupHandler },
  { name: 'cleanup unpack', usage: 'cleanup unpack <key>', args: 1, summary: 'Write the archived files of a story to <workDir>/unpacked/<key>', run: cleanupUnpackHandler },
  { name: 'knowledge refresh', usage: 'knowledge refresh <repo>', args: 1, summary: 'Make the knowledge of a repository again', run: queuedHandler('knowledge refresh') },
  { name: 'knowledge show', usage: 'knowledge show [<repo>]', summary: 'Show the knowledge files and their freshness', run: knowledgeHandler },
  { name: 'knowledge clear', usage: 'knowledge clear <repo>', args: 1, summary: 'Move the knowledge files of a repository to history', run: queuedHandler('knowledge clear') },
  { name: 'best-practices status', usage: 'best-practices status', args: 0, summary: 'Show the age of the best practices files', run: bestPracticesHandler('status') },
  { name: 'best-practices update', usage: 'best-practices update <tech> [--version <line>] | --all', summary: 'Update the best practices library with the agent', run: bestPracticesHandler('update') },
  { name: 'lead status', usage: 'lead status', args: 0, summary: 'Running units, queue, breakers, blocked units, failures', run: leadHandler },
  { name: 'config show', usage: 'config show', args: 0, summary: 'Print the merged config with the source of each value', run: configHandler('show') },
  { name: 'config schema', usage: 'config schema', args: 0, summary: 'Print the JSON Schema of the config', run: configHandler('schema') },
  { name: 'plugin add', usage: 'plugin add <tarball | name@version>', args: 1, summary: 'Install a plugin into plugins.dir', run: pluginHandler('add') },
  { name: 'plugin list', usage: 'plugin list', args: 0, summary: 'List the plugins with version, hash and contributions', run: pluginHandler('list') },
  { name: 'doctor', usage: 'doctor', args: 0, summary: 'Check the setup: plugins, module checks, git, gitleaks', run: doctorHandler },
  { name: 'health', usage: 'health', args: 0, summary: 'Exit 0 when the heartbeat of serve is young enough, else 1', run: healthHandler },
];

/** Finds the command of the first words. A two-word name wins over a one-word name. */
export function findCommand(words: readonly string[]): { spec: CommandSpec; rest: string[] } | undefined {
  const two = COMMANDS.find((spec) => spec.name === words.slice(0, 2).join(' '));
  if (two !== undefined) return { spec: two, rest: words.slice(2) };
  const one = COMMANDS.find((spec) => spec.name === words[0]);
  return one === undefined ? undefined : { spec: one, rest: words.slice(1) };
}

/** A command that a module adds: `railhand <module id> <name>` (AC-801.3). */
export interface ModuleCommandName {
  moduleId: string;
  name: string;
}

/** The text of `--help`: the commands, the module commands under their module ID, the global options and the exit codes. */
export function helpLines(moduleCommands: readonly ModuleCommandName[]): string[] {
  const width = Math.max(...COMMANDS.map((spec) => spec.usage.length)) + 2;
  const lines = ['railhand: the orchestrator for AI coding agents', '', 'Usage: railhand <command> [options]', '', 'Commands:'];
  for (const spec of COMMANDS) lines.push(`  ${spec.usage.padEnd(width)}${spec.summary}`);
  if (moduleCommands.length > 0) {
    lines.push('', 'Commands of modules:');
    for (const command of moduleCommands) lines.push(`  ${command.moduleId} ${command.name}`);
  }
  lines.push(
    '',
    'Global options:',
    '  --config <file>   Config file (default: RAILHAND_CONFIG, then ~/.railhand/config.yaml)',
    '  --mode <mode>     local, github-actions or service',
    '  --dry-run         run-once: print each action as a JSON line and write nothing',
    '  --issue <key>     run-once, resume, cancel: handle only this story',
    '  --fresh-work-dir  run-once: use a new temp folder as workDir and delete it after the run',
    '  --list-due        run-once: print the keys of new starts and due stories, write nothing (with --json: a JSON array)',
    '  --setup           serve: run only the web page, so a person can fix the config in Settings. No story is handled',
    '  --help, -h        Print this text',
    '  --version, -v     Print the version of railhand. Use it alone',
    '',
    'Exit codes: 0 success, 1 a check or the command failed, 2 usage or config error, 130 stopped by SIGINT',
  );
  return lines;
}
