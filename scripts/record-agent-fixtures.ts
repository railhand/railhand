import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { exists } from './lib/files.ts';
import { runCapture } from './lib/run.ts';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';
import { scrubText } from './scrub-fixture.ts';

/**
 * Records the output of one call of an agent CLI as a test fixture (AC-1307.7). It runs the CLI in a new scratch folder,
 * takes its stdout, removes the data of the person who records, and writes the file. A call of a real CLI can cost money,
 * so no test calls one.
 */

const USAGE = 'Usage: node scripts/record-agent-fixtures.ts --out <file.jsonl> [--prompt <text>] -- <program> [argument...]';
const DEFAULT_PROMPT = 'Reply with the word OK.';
/** The folder that a fixture names in place of the scratch folder, which holds a folder name of the person on macOS. */
const WORK_FOLDER = '/work/checkout';
/** Keys of the `init` event of `claude` that name the setup of the person. No module reads them. */
const PERSONAL_INIT_KEYS = new Set(['mcp_servers', 'plugins', 'memory_paths', 'messaging_socket_path']);
/** The random IDs of a run: UUIDs, and the message, request and tool call IDs of the model API. */
const RANDOM_ID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b(?:msg|req|toolu)_(?!fixture)[A-Za-z0-9]{12,}/g;

/** Drops a hook event and the personal keys of an `init` event. Any other line stays as it is. */
function cleanEvent(line: string): string[] {
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    return [line];
  }
  if (typeof event !== 'object' || event === null || !('type' in event) || event.type !== 'system' || !('subtype' in event)) return [line];
  if (typeof event.subtype === 'string' && event.subtype.startsWith('hook_')) return [];
  if (event.subtype !== 'init') return [line];
  return [JSON.stringify(Object.fromEntries(Object.entries(event).filter(([key]) => !PERSONAL_INIT_KEYS.has(key))))];
}

/** Gives each random ID a fixed fake one, so a new recording changes only what the CLI changed. Equal IDs stay equal. */
function fakeIds(text: string): string {
  const seen = new Map<string, string>();
  return text.replace(RANDOM_ID, (id) => {
    const number = String(seen.size + 1);
    const prefix = id.includes('_') ? id.slice(0, id.indexOf('_')) : undefined;
    const fake = seen.get(id) ?? (prefix === undefined ? `00000000-0000-7000-8000-${number.padStart(12, '0')}` : `${prefix}_fixture_${number.padStart(4, '0')}`);
    seen.set(id, fake);
    return fake;
  });
}

/** Replaces the paths of the scratch folder, also in their JSON form, then tokens, emails and home folders (AC-1307.3). */
function scrub(text: string, folders: readonly string[]): string {
  let clean = text;
  for (const folder of folders) clean = clean.replaceAll(JSON.stringify(folder).slice(1, -1), WORK_FOLDER).replaceAll(folder, WORK_FOLDER);
  return scrubText(clean).text;
}

interface Recording {
  readonly out: string;
  readonly prompt: string;
  readonly program: string;
  readonly args: string[];
}

function parseCommandLine(argv: string[]): Recording | undefined {
  const end = argv.indexOf('--');
  if (end < 0) return undefined;
  const [program, ...args] = argv.slice(end + 1);
  try {
    const { values } = parseArgs({ args: argv.slice(0, end), options: { out: { type: 'string' }, prompt: { type: 'string' } } });
    if (program === undefined || values.out === undefined) return undefined;
    return { out: resolve(values.out), prompt: values.prompt ?? DEFAULT_PROMPT, program, args };
  } catch {
    return undefined;
  }
}

/** Only the first line names the version. `copilot` adds a line about updates. */
function firstLine(text: string): string {
  return text.split('\n')[0]?.trim() ?? '';
}

/** Runs the CLI in `scratch` and writes the fixture and `version.txt`. Returns the exit code of this script. */
async function record(job: Recording, scratch: string, log: Log): Promise<number> {
  const asked = await runCapture(job.program, ['--version'], scratch);
  const version = firstLine(asked.stdout.toString('utf8'));
  if (asked.code !== 0 || version === '') {
    log(`Cannot run "${job.program} --version": ${asked.stderr.trim()}`);
    return 1;
  }
  const versionFile = join(dirname(job.out), 'version.txt');
  const known = (await exists(versionFile)) ? firstLine(await readFile(versionFile, 'utf8')) : undefined;
  // Checked before the call that costs money: the tests read the version of a fixture from its folder.
  if (known !== undefined && known !== version) {
    log(`${versionFile} says "${known}", but the CLI says "${version}". Record into the folder of this version.`);
    return 1;
  }
  await writeFile(join(scratch, 'notes.txt'), 'hello from file\n');
  const result = await runCapture(job.program, job.args, scratch, { input: job.prompt });
  // The longer real path goes first, because on macOS it holds the other one.
  const folders = [await realpath(scratch), scratch];
  if (result.stderr.trim() !== '') log(`stderr of the CLI:\n${scrub(result.stderr.trim(), folders)}`);
  log(`exit code of the CLI: ${String(result.code)}`);
  const lines = result.stdout.toString('utf8').split('\n').filter((line) => line.trim() !== '').flatMap(cleanEvent);
  if (lines.length === 0) {
    log('The CLI wrote nothing to stdout, so no file was written.');
    return 1;
  }
  await mkdir(dirname(job.out), { recursive: true });
  await writeFile(job.out, `${fakeIds(scrub(lines.join('\n'), folders))}\n`);
  await writeFile(versionFile, `${version}\n`);
  log(`Wrote ${job.out}. Read it before you commit it.`);
  return 0;
}

/** Command line, see `USAGE`. The exit code of the CLI is only printed, because a recording of an error is wanted too. */
export async function main(argv: string[], log: Log): Promise<number> {
  const job = parseCommandLine(argv);
  if (job === undefined) {
    log(USAGE);
    return 2;
  }
  const scratch = await mkdtemp(join(tmpdir(), 'railhand-record-'));
  try {
    return await record(job, scratch, log);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), consoleLog);
}
