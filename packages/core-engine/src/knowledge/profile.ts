import { createHash } from 'node:crypto';
import { z } from 'zod';
import { parseDocument, renderDocument } from './frontmatter.ts';

const CommandValue = z.union([z.string(), z.array(z.string())]);
const EnvValue = z.union([z.string(), z.null()]).transform((value) => value ?? '');

/** `timeouts` in minutes per command. An entry that is not a number is dropped, as the gates do. */
const Timeouts = z.record(z.string(), z.unknown()).transform((record) => Object.fromEntries(Object.entries(record).filter((entry): entry is [string, number] => typeof entry[1] === 'number')));

const ProfileSchema = z.object({
  technologies: z.array(z.object({ name: z.string(), version: z.union([z.null(), z.coerce.string()]).transform((value) => value ?? '') })).default([]),
  tools: z.array(z.object({ name: z.string(), command: CommandValue, expect: z.string().optional() })).default([]),
  env: z.record(z.string(), EnvValue).default({}),
  commands: z.record(z.string(), CommandValue).default({}),
  verified: z.boolean().optional(),
  timeouts: Timeouts.optional().catch(undefined),
  autonomy: z.string().optional(),
  humanReviewAreas: z.array(z.string()).optional().catch(undefined),
});

/** A profile command: a list of arguments, or a string that is split at spaces (FR-512). */
export type CommandValue = z.infer<typeof CommandValue>;

/** The parts of the front matter of `profile.md` that the orchestrator reads. */
export type Profile = z.infer<typeof ProfileSchema>;

/** The names of the profile commands that a person may change (section 3.1 of the spec). */
export const COMMAND_NAMES = ['install', 'format', 'lint', 'build', 'fastTest', 'fullCheck', 'architecture', 'complexity', 'licenses'] as const;

/** Reads the front matter of `profile.md`. */
export function readProfile(text: string): { ok: true; profile: Profile } | { ok: false; reason: string } {
  const doc = parseDocument(text);
  if (doc === undefined) return { ok: false, reason: 'profile.md has no valid front matter' };
  const parsed = ProfileSchema.safeParse(doc.data);
  if (parsed.success) return { ok: true, profile: parsed.data };
  const issue = parsed.error.issues[0];
  return { ok: false, reason: `profile.md front matter is not valid: ${issue?.path.map(String).join('.') ?? ''} ${issue?.message ?? ''}`.trim() };
}

/** The result of the command grammar check. */
export type ParsedCommand = { ok: true; argv: string[] } | { ok: false; reason: string };

const OPERATORS = ['&&', '||', '|', ';', '>', '<', '`', '$('];

function splitWords(line: string): string[] | undefined {
  const words: string[] = [];
  let word = '';
  let quoted = false;
  let started = false;
  for (const char of line) {
    if (char === '"') {
      quoted = !quoted;
      started = true;
    } else if (!quoted && /\s/.test(char)) {
      if (started) words.push(word);
      word = '';
      started = false;
    } else {
      word += char;
      started = true;
    }
  }
  if (quoted) return undefined;
  if (started) words.push(word);
  return words;
}

function problemOf(argv: string[]): string | undefined {
  const first = argv[0] ?? '';
  const assignment = /^[A-Za-z_][A-Za-z0-9_]*=/.exec(first);
  if (assignment !== null) return `starts with ${first}. Put variables in env of the profile`;
  for (const word of argv) {
    const operator = OPERATORS.find((candidate) => word.includes(candidate));
    if (operator !== undefined) return `has the shell operator ${operator}. A command is an argument list without a shell`;
    const placeholder = /\{[A-Za-z_][\w-]*\}/.exec(word);
    if (placeholder !== null && placeholder[0] !== '{module}') return `has the placeholder ${placeholder[0]}. Only {module} is allowed`;
  }
  return undefined;
}

/** Checks the grammar of FR-512 and gives the argument list. */
export function parseCommand(value: CommandValue): ParsedCommand {
  const argv = typeof value === 'string' ? splitWords(value) : value;
  if (argv === undefined) return { ok: false, reason: 'has a double quote that is not closed' };
  if (argv.length === 0 || (argv[0] ?? '').trim() === '') return { ok: false, reason: 'is empty' };
  const problem = problemOf(argv);
  return problem === undefined ? { ok: true, argv } : { ok: false, reason: problem };
}

/**
 * The text of an argument list that `parseCommand` reads back as the same list: a word with a space is put in double quotes.
 * A word with a double quote cannot be written, so the result is `undefined`.
 */
export function formatCommand(argv: readonly string[]): string | undefined {
  if (argv.some((word) => word.includes('"'))) return undefined;
  return argv.map((word) => (word === '' || /\s/.test(word) ? `"${word}"` : word)).join(' ');
}

/** Replaces `{module}` in each argument. */
export function expandModule(argv: readonly string[], module: string): string[] {
  return argv.map((word) => word.replaceAll('{module}', module));
}

function isEmpty(value: CommandValue): boolean {
  return typeof value === 'string' ? value.trim() === '' : value.length === 0;
}

/** One command that does not follow the grammar. */
export interface CommandProblem {
  name: string;
  reason: string;
}

/** Checks all commands and tool commands of a profile (AC-512.1). An empty command means "none" and is not checked. */
export function checkProfileCommands(profile: Profile): CommandProblem[] {
  const problems: CommandProblem[] = [];
  for (const [name, value] of Object.entries(profile.commands)) {
    if (isEmpty(value)) continue;
    const parsed = parseCommand(value);
    if (!parsed.ok) problems.push({ name, reason: `The command ${name} ${parsed.reason}` });
  }
  for (const tool of profile.tools) {
    const parsed = parseCommand(tool.command);
    if (!parsed.ok) problems.push({ name: `tools.${tool.name}`, reason: `The check command of tool ${tool.name} ${parsed.reason}` });
  }
  return problems;
}

function normalized(value: CommandValue): CommandValue {
  const parsed = parseCommand(value);
  return parsed.ok ? parsed.argv : value;
}

/** The settings that are part of the approval besides the commands: a `autonomy` that is not `full`, and the `humanReviewAreas` (sorted). */
function settingsOf(profile: Profile): { autonomy?: string; humanReviewAreas?: string[] } {
  const autonomy = (profile.autonomy ?? '').trim();
  const areas = [...(profile.humanReviewAreas ?? [])].map((area) => area.trim()).filter((area) => area !== '').sort();
  return { ...(autonomy === '' || autonomy === 'full' ? {} : { autonomy }), ...(areas.length === 0 ? {} : { humanReviewAreas: areas }) };
}

/**
 * The SHA-256 of `commands`, `env` and `tools` of a profile (AC-512.3). The form of a command does not matter.
 * A set `autonomy` (not `full`) and a list of `humanReviewAreas` are part of it too, so a change of them needs a new approval.
 * A profile without them keeps the hash of the first version.
 */
export function approvalHash(profile: Profile): string {
  const commands = Object.fromEntries(
    Object.entries(profile.commands)
      .filter(([, value]) => !isEmpty(value))
      .map(([name, value]) => [name, normalized(value)] as const)
      .sort(([left], [right]) => left.localeCompare(right)),
  );
  const env = Object.fromEntries(Object.entries(profile.env).sort(([left], [right]) => left.localeCompare(right)));
  const tools = profile.tools.map((tool) => ({ name: tool.name, command: normalized(tool.command), expect: tool.expect ?? '' }));
  return createHash('sha256').update(JSON.stringify({ commands, env, tools, ...settingsOf(profile) })).digest('hex');
}

/** Writes new command lines into the front matter of `profile.md` (AC-512.4). Other keys and the body stay. */
export function setProfileCommands(text: string, changes: Record<string, string>): { ok: true; text: string } | { ok: false; reason: string } {
  const doc = parseDocument(text);
  if (doc === undefined) return { ok: false, reason: 'profile.md has no valid front matter' };
  const unknown = Object.keys(changes).find((name) => !(COMMAND_NAMES as readonly string[]).includes(name));
  if (unknown !== undefined) return { ok: false, reason: `"${unknown}" is not a command name. Use one of ${COMMAND_NAMES.join(', ')}` };
  const current = typeof doc.data.commands === 'object' && doc.data.commands !== null ? (doc.data.commands as Record<string, unknown>) : {};
  return { ok: true, text: renderDocument({ ...doc.data, commands: { ...current, ...changes } }, doc.body) };
}
