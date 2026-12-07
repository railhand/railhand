import { errorMessage } from '@railhand/core-api';
import { parseArgs } from 'node:util';

/** The global options of FR-801 and the flags of single commands. */
export interface CliFlags {
  dryRun: boolean;
  issue?: string;
  freshWorkDir: boolean;
  help: boolean;
  /** `run-once --list-due`: print the keys of the stories with a due unit and write nothing (AC-809.4). */
  listDue: boolean;
  /** `run-once --list-due --json`: print the keys as one JSON array. */
  json: boolean;
  /** `best-practices update --version <line>`. */
  version?: string;
  /** `best-practices update --all`. */
  all: boolean;
  /** `serve --setup`: only the web page runs, for the page "Settings" (FR-815). */
  setup: boolean;
}

/** The arguments split into flags and words. */
export interface ParsedCli {
  flags: CliFlags;
  positionals: string[];
}

/** The result of `parseCli`. A wrong option gives a message and the exit code 2 (AC-801.2). */
export type ParseResult = { ok: true; value: ParsedCli } | { ok: false; message: string };

/** Reads the arguments with `node:util` `parseArgs` (AC-801.1). Unknown options are errors. */
export function parseCli(argv: string[]): ParseResult {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        config: { type: 'string' },
        mode: { type: 'string' },
        'dry-run': { type: 'boolean' },
        issue: { type: 'string' },
        'fresh-work-dir': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        'list-due': { type: 'boolean' },
        json: { type: 'boolean' },
        version: { type: 'string' },
        all: { type: 'boolean' },
        setup: { type: 'boolean' },
      },
    });
    const flags: CliFlags = {
      dryRun: values['dry-run'] === true,
      freshWorkDir: values['fresh-work-dir'] === true,
      help: values.help === true,
      listDue: values['list-due'] === true,
      json: values.json === true,
      all: values.all === true,
      setup: values.setup === true,
      ...(values.issue === undefined ? {} : { issue: values.issue }),
      ...(values.version === undefined ? {} : { version: values.version }),
    };
    return { ok: true, value: { flags, positionals } };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}
