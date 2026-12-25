import { OrchError } from '@railhand/core-api';
import { readApprovedProfile } from '../knowledge/approved-profile.ts';
import { parseDocument } from '../knowledge/frontmatter.ts';
import { knowledgeDirOf } from '../knowledge/kinds.ts';
import { formatCommand, parseCommand } from '../knowledge/profile.ts';
import type { GateProfile, ProfileCommands } from '../gates/types.ts';
import { parseAutonomy } from '../workflow/autonomy.ts';
import type { ProfileService, RepoSettings } from './services.ts';

const COMMAND_KEYS = ['install', 'format', 'lint', 'build', 'fastTest', 'fullCheck', 'architecture', 'complexity', 'licenses'] as const;

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function list(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : undefined;
}

/** A path of the profile: trimmed. An empty text means "not set". */
function pathText(value: unknown): string | undefined {
  const trimmed = text(value)?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

/** The path entries of the profile: trimmed. Empty entries are ignored. */
function pathList(value: unknown): string[] | undefined {
  const entries = list(value);
  return entries === undefined ? undefined : entries.map((entry) => entry.trim()).filter((entry) => entry !== '');
}

/**
 * A command as a text that the gates read back as the same argument list. It is read with `parseCommand`, the parser of the approved
 * grammar (D-27, AC-512.1), so what runs is what the owner approved. An empty command or a command against the grammar means "not set".
 */
function commandText(value: unknown): string | undefined {
  if (typeof value !== 'string' && !Array.isArray(value)) return undefined;
  const parsed = parseCommand(Array.isArray(value) ? (list(value) ?? []) : value);
  return parsed.ok ? formatCommand(parsed.argv) : undefined;
}

/** What `profile.md` gives to the engine: the gate profile, the settings and the environment. */
export interface ProfileFacts {
  gate: GateProfile;
  settings: RepoSettings;
  env: Record<string, string>;
}

type Data = Record<string, unknown>;

function commandsOf(data: Data): ProfileCommands {
  const raw = typeof data.commands === 'object' && data.commands !== null ? (data.commands as Data) : {};
  const commands: ProfileCommands = {};
  for (const key of COMMAND_KEYS) {
    const value = commandText(raw[key]);
    if (value !== undefined) commands[key] = value;
  }
  return commands;
}

function numbersOf(value: unknown): Record<string, number> | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number'));
}

/** The profile `env`. An empty value means "the current value" (AC-512.2): it is taken from `baseEnv`, or left out without it. */
function envOf(value: unknown, baseEnv: Readonly<Record<string, string>> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  if (typeof value !== 'object' || value === null) return env;
  for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {
    const resolved = entry === '' || entry === null ? baseEnv[name] : entry;
    if (typeof resolved === 'string' && resolved !== '') env[name] = resolved;
  }
  return env;
}

/** Adds the key only when the value is set. */
function only<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

/** The module folders of the optional `modules` list: a text, or an object with a `path`. */
function modulesOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((entry: unknown) => {
    const path = typeof entry === 'object' && entry !== null ? text((entry as Data).path) : text(entry);
    return path === undefined || path.trim() === '' ? [] : [path.trim()];
  });
}

function gateOf(data: Data): GateProfile {
  return {
    commands: commandsOf(data),
    ...only('coverageReport', pathText(data.coverageReport)),
    ...only('coverageFormat', text(data.coverageFormat)),
    ...only('testResults', pathList(data.testResults)),
    ...only('skipTests', list(data.skipTests)),
    ...only('protectedPaths', list(data.protectedPaths)),
    ...only('generatedPaths', list(data.generatedPaths)),
    ...only('modules', modulesOf(data.modules)),
    ...only('timeouts', numbersOf(data.timeouts)),
  };
}

/** Reads the front matter of `profile.md` (quality-gates section 3.1). A missing or broken file gives no commands. */
export function parseProfileFacts(content: string | undefined, baseEnv?: Readonly<Record<string, string>>): ProfileFacts {
  const data: Data = (content === undefined ? undefined : parseDocument(content)?.data) ?? {};
  const settings: RepoSettings = { autonomy: parseAutonomy(text(data.autonomy)), humanReviewAreas: list(data.humanReviewAreas) ?? [], ...only('commitFormat', text(data.commitFormat)) };
  return { gate: gateOf(data), settings, env: envOf(data.env, baseEnv) };
}

/** The profile facts and whether the commands in them are approved (D-27). */
export interface ApprovedFacts {
  facts: ProfileFacts;
  approved: boolean;
  /** Why the commands are not approved. */
  reason?: string;
}

/** The facts of a profile that is not approved: no commands, no env, and the strictest autonomy. Its own `autonomy` and `humanReviewAreas` are not used (they are part of the approval). */
function withoutCommands(facts: ProfileFacts): ProfileFacts {
  return { ...facts, gate: { ...facts.gate, commands: {} }, env: {}, settings: { ...facts.settings, autonomy: 'unverified', humanReviewAreas: [] } };
}

/**
 * Reads the profile of a repository from its knowledge folder (`repos/<folder>/knowledge/profile.md`) through `readApprovedProfile`.
 * `facts` and `settings` never give the commands and the env of a profile that is not approved. `approvedFacts` is the way for code
 * that runs a command: it throws a `permanent` error when the commands are not approved (D-27, AC-512.2).
 * `humanReviewAreas` is an optional list of globs in the front matter (a chosen detail, see the README).
 */
export class FileProfileService implements ProfileService {
  readonly #workDir: string;
  readonly #folderOf: (repository: string) => string;
  readonly #baseEnv: Readonly<Record<string, string>> | undefined;

  /** `baseEnv` is a copy of `process.env`. It gives the value of a profile `env` entry with an empty value. */
  constructor(workDir: string, folderOf: (repository: string) => string, baseEnv?: Readonly<Record<string, string>>) {
    this.#workDir = workDir;
    this.#folderOf = folderOf;
    this.#baseEnv = baseEnv;
  }

  async #read(repository: string): Promise<ApprovedFacts> {
    const approved = await readApprovedProfile(knowledgeDirOf(this.#workDir, this.#folderOf(repository)));
    if (approved.ok) return { facts: parseProfileFacts(approved.value.text, this.#baseEnv), approved: true };
    if (approved.current === undefined) return { facts: parseProfileFacts(undefined), approved: true };
    return { facts: withoutCommands(parseProfileFacts(approved.current, this.#baseEnv)), approved: false, reason: approved.reason };
  }

  /** The settings and the data of the profile. The commands and the env are empty when they are not approved. */
  async facts(repository: string): Promise<ProfileFacts> {
    return (await this.#read(repository)).facts;
  }

  /** The facts for code that runs profile commands. It throws when the commands of `profile.md` are not approved. */
  async approvedFacts(repository: string): Promise<ProfileFacts> {
    const read = await this.#read(repository);
    if (read.approved) return read.facts;
    throw new OrchError('permanent', `${read.reason ?? 'The commands of profile.md are not approved'} for ${repository}. Answer the approval question of the knowledge step before commands run`, { system: 'engine' });
  }

  /** The env of the approved profile for an agent run. An unapproved profile gives `{}`. */
  async env(repository: string): Promise<Record<string, string>> {
    return (await this.facts(repository)).env;
  }

  async settings(repository: string): Promise<RepoSettings> {
    return (await this.facts(repository)).settings;
  }

  async generatedPaths(repository: string): Promise<string[]> {
    return (await this.facts(repository)).gate.generatedPaths ?? [];
  }
}
