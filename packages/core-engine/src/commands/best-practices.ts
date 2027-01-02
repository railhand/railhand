import { parseArgs } from 'node:util';
import type { BestPracticesProvider, Clock, CommandIo, LibraryFileRef, RunMode } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import type { CoreConfig } from '../config/core-schema.ts';
import { chooseLine, newestLine, parseIndex, updateProblems } from '../knowledge/best-practices.ts';
import { checkBeforeSave, describeFindings } from '../knowledge/checks.ts';
import { KnowledgeStore } from '../knowledge/files.ts';
import { parseDocument, renderDocument, appendChangeLog } from '../knowledge/frontmatter.ts';
import { parseDuration } from '../knowledge/freshness.ts';
import { knowledgeDirOf } from '../knowledge/kinds.ts';
import { readProfile } from '../knowledge/profile.ts';
import { knownRepositories } from '../knowledge/repositories.ts';
import type { KnowledgeUnits } from '../knowledge/types.ts';
import type { SkillScan } from '../prompts/skills.ts';
import { safeGit } from '../platform/safe-git.ts';

/** What the `best-practices` commands need. */
export interface BestPracticesCommandDeps {
  /** Only `status` reads it. `update` never uses the work folder or its lock (AC-510.4). */
  workDir: string;
  mode: RunMode;
  config: { knowledge: Pick<CoreConfig['knowledge'], 'maxFileKb'>; bestPractices: Pick<CoreConfig['bestPractices'], 'maxAge' | 'maxTechnologies'> };
  clock: Clock;
  /** Missing for the adapter `none`. */
  provider?: Pick<BestPracticesProvider, 'id' | 'writable' | 'list' | 'read' | 'readWithoutOverrides' | 'write'> | undefined;
  /** True when the agent module has `capabilities.webSearch`. */
  webSearch: boolean;
  /** True while the config has `localModel`. A local model has no web search (AC-608.5). */
  localModel?: boolean;
  units?: Pick<KnowledgeUnits, 'updateBestPractices'>;
  scan: SkillScan;
  /** The folder of the library, for `git diff` after an update. */
  libraryDir?: string;
  /** Prints the changes of a folder. Default: `git diff` in that folder. */
  gitDiff?: (dir: string) => Promise<string>;
  /** Aborted at SIGINT or SIGTERM. It stops the agent run, and no other technology starts. */
  signal?: AbortSignal;
}

const DAY_MS = 86_400_000;
const LIBRARY_PATH = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;
/** A file of the best-practices pack has at most 20 KB (AC-2102.1). The repository knowledge limit is separate. */
const LIBRARY_MAX_KB = 20;

function ageDays(deps: BestPracticesCommandDeps, updated: string | undefined): number | undefined {
  const time = Date.parse(updated ?? '');
  return Number.isNaN(time) ? undefined : Math.floor((deps.clock.now().getTime() - time) / DAY_MS);
}

function describeRef(deps: BestPracticesCommandDeps, ref: LibraryFileRef, io: CommandIo): void {
  const age = ageDays(deps, ref.updated);
  const name = `${ref.technology}/${ref.file}`;
  io.out(`    ${name}  updated ${ref.updated ?? 'unknown'}  ${age === undefined ? 'age unknown' : `${String(age)} days old`}`);
  if (age !== undefined && age * DAY_MS > parseDuration(deps.config.bestPractices.maxAge)) {
    io.out(`    OLD ${name} (updated ${ref.updated ?? 'unknown'}, ${String(age)} days, the limit is ${deps.config.bestPractices.maxAge})`);
  }
}

async function statusOfTechnology(deps: BestPracticesCommandDeps, provider: NonNullable<BestPracticesCommandDeps['provider']>, refs: LibraryFileRef[], tech: { name: string; version: string }, io: CommandIo): Promise<void> {
  const own = refs.filter((ref) => ref.technology === tech.name);
  const indexRef = own.find((ref) => ref.file === 'index.md');
  const index = indexRef === undefined ? undefined : parseIndex((await provider.read(indexRef)) ?? '');
  if (index === undefined) {
    io.out(`  MISSING ${tech.name}: no library files`);
    return;
  }
  const choice = chooseLine(index, tech.version, own.map((ref) => ref.file));
  const version = choice.version === undefined ? '(unknown version)' : tech.version;
  io.out(`  ${tech.name} ${version}: line ${choice.line === '' ? 'none' : choice.line}, lines in the library ${index.lines.join(', ')}`);
  const common = own.find((ref) => ref.file === 'common.md');
  if (common === undefined) io.out(`    MISSING ${tech.name}/common.md`);
  else describeRef(deps, common, io);
  if (choice.missing) io.out(`    MISSING ${tech.name}/${choice.line}.md${choice.used === undefined ? ' (only common.md is used)' : ` (${choice.used}.md is used)`}`);
  const lineFile = choice.used === undefined ? undefined : `${choice.used}.md`;
  const lineRef = own.find((ref) => ref.file === lineFile);
  if (lineRef !== undefined) describeRef(deps, lineRef, io);
}

async function status(deps: BestPracticesCommandDeps, io: CommandIo): Promise<number> {
  const repositories = await knownRepositories(deps.workDir);
  if (repositories.length === 0) {
    io.out('No repository has knowledge yet');
    return 0;
  }
  const refs = (await deps.provider?.list()) ?? [];
  for (const repository of repositories) {
    io.out(repository);
    const file = await new KnowledgeStore(knowledgeDirOf(deps.workDir, repository)).read('profile.md');
    const profile = file === undefined ? undefined : readProfile(file.text);
    if (!profile?.ok) {
      io.out('  The profile is missing or not valid');
      continue;
    }
    if (deps.provider === undefined) {
      io.out('  No best-practices provider is set, only the knowledge of the model is used');
      continue;
    }
    for (const tech of profile.profile.technologies.slice(0, deps.config.bestPractices.maxTechnologies)) {
      await statusOfTechnology(deps, deps.provider, refs, tech, io);
    }
  }
  return 0;
}

interface UpdateArgs {
  technology: string | undefined;
  version: string | undefined;
  all: boolean;
}

function parseUpdateArgs(args: string[]): UpdateArgs {
  const { values, positionals } = parseArgs({ args, strict: false, allowPositionals: true, options: { all: { type: 'boolean' }, version: { type: 'string' } } });
  return { all: values.all === true, technology: positionals[0], version: typeof values.version === 'string' ? values.version : undefined };
}

/** The files that `update-best-practices` gave, with the date and the change log line set by the orchestrator. */
function stamp(deps: BestPracticesCommandDeps, content: string, changeLogLine: string | undefined): string {
  const doc = parseDocument(content);
  if (doc === undefined) return content;
  const date = deps.clock.now().toISOString().slice(0, 10);
  const body = changeLogLine === undefined || changeLogLine.trim() === '' || doc.body.includes(changeLogLine) ? doc.body : appendChangeLog(doc.body, `${date}: ${changeLogLine.trim()}`);
  return renderDocument({ ...doc.data, updated: date }, body);
}

async function checkAll(deps: BestPracticesCommandDeps, technology: string, files: { path: string; content: string }[], io: CommandIo): Promise<boolean> {
  let ok = true;
  for (const file of files) {
    if (!LIBRARY_PATH.test(file.path)) {
      io.err(`${file.path} is not a library path. Use <technology>/<file>.md`);
      ok = false;
      continue;
    }
    if (!file.path.startsWith(`${technology}/`)) {
      io.err(`${file.path} is not a file of the technology ${technology}`);
      ok = false;
      continue;
    }
    const kind = file.path.endsWith('/index.md') ? 'library-index' : 'library';
    const findings = await checkBeforeSave(file.content, kind, LIBRARY_MAX_KB, deps.scan);
    if (findings.length > 0) {
      io.err(`${file.path} was not saved: ${describeFindings(findings)}`);
      ok = false;
    }
  }
  return ok;
}

/** Checks that the lines of `index.md` and the line files of the technology still agree after the update. */
async function checkLines(provider: Provider, technology: string, files: { path: string; content: string }[], io: CommandIo): Promise<boolean> {
  const own = (await provider.list()).filter((ref) => ref.technology === technology);
  const indexRef = own.find((ref) => ref.file === 'index.md');
  const current = indexRef === undefined ? undefined : await readStored(provider, indexRef);
  const written = files.map((file) => ({ file: file.path.slice(technology.length + 1), content: file.content }));
  const problems = updateProblems(current, own.map((ref) => ref.file), written);
  for (const problem of problems) io.err(`Nothing was saved for ${technology}: ${problem}`);
  return problems.length === 0;
}

async function printDiff(deps: BestPracticesCommandDeps, written: string[], io: CommandIo): Promise<void> {
  for (const path of written) io.out(`Written: ${path}`);
  if (deps.libraryDir === undefined) return;
  try {
    const dir = deps.libraryDir;
    const diff = await (deps.gitDiff ?? ((folder: string) => safeGit(['diff', '--', '.'], { cwd: folder })))(dir);
    io.out(diff.trim() === '' ? 'git diff: no change to tracked files' : diff.trimEnd());
  } catch (error) {
    io.out(`git diff is not available: ${errorMessage(error)}`);
  }
}

type Provider = NonNullable<BestPracticesCommandDeps['provider']>;
type UpdateRun = Awaited<ReturnType<KnowledgeUnits['updateBestPractices']>> | undefined;

/**
 * How `update` reads a library file: without the local override rules (AC-1401.5). The agent gets this text and its
 * answer is written back into the library, so an override rule in the text would end up there.
 */
function readStored(provider: Provider, ref: LibraryFileRef): Promise<string | undefined> {
  return provider.readWithoutOverrides === undefined ? provider.read(ref) : provider.readWithoutOverrides(ref);
}

/** Runs `update-best-practices` with the current file of the line and the index and common files as context. */
async function askAgent(deps: BestPracticesCommandDeps, provider: Provider, technology: string, line: string): Promise<UpdateRun> {
  const refs = (await provider.list()).filter((ref) => ref.technology === technology);
  const own = (file: string): LibraryFileRef | undefined => refs.find((ref) => ref.file === file);
  const readOwn = async (file: string): Promise<string | undefined> => {
    const ref = own(file);
    return ref === undefined ? undefined : readStored(provider, ref);
  };
  const context = [];
  for (const file of ['index.md', 'common.md']) {
    const text = await readOwn(file);
    if (text !== undefined) context.push({ name: `library/${file}`, content: text });
  }
  return deps.units?.updateBestPractices({
    storyKey: `best-practices-${technology}`,
    repository: technology,
    round: 1,
    variables: { technology, versionLine: line, currentFile: (await readOwn(`${line}.md`)) ?? 'The file does not exist yet.' },
    contextFiles: context,
    ...(deps.signal === undefined ? {} : { signal: deps.signal }),
  });
}

async function writeFiles(provider: Provider, files: { path: string; content: string }[], io: CommandIo): Promise<number | undefined> {
  try {
    for (const file of files) {
      const [tech = '', name = ''] = file.path.split('/');
      await provider.write({ technology: tech, file: name }, file.content);
    }
  } catch (error) {
    io.err(errorMessage(error));
    return (error as { kind?: string }).kind === 'permanent' ? 2 : 1;
  }
  return undefined;
}

async function updateOne(deps: BestPracticesCommandDeps, provider: Provider, technology: string, line: string, io: CommandIo): Promise<number> {
  const run = await askAgent(deps, provider, technology, line);
  if (!run?.ok) {
    io.err(`update-best-practices failed for ${technology}: ${run?.ok === false ? run.message : 'no agent is available'}`);
    return 1;
  }
  if (!run.result.changed || run.result.files.length === 0) {
    io.out(`No change for ${technology} ${line}`);
    return 0;
  }
  const files = run.result.files.map((file) => ({ path: file.path, content: stamp(deps, file.content, run.result.changeLogLine) }));
  if (!(await checkAll(deps, technology, files, io))) return 1;
  if (!(await checkLines(provider, technology, files, io))) return 1;
  const failed = await writeFiles(provider, files, io);
  if (failed !== undefined) return failed;
  await printDiff(deps, files.map((file) => file.path), io);
  return 0;
}

/** The reason why `update` cannot run (exit code 2), or `undefined`. */
function updateRefusal(deps: BestPracticesCommandDeps): string | undefined {
  if (deps.mode !== 'local') return 'best-practices update works only in local mode';
  if (deps.localModel === true) return 'best-practices update needs web search. A local model has no web search. Run it with a config without localModel';
  if (!deps.webSearch) return 'best-practices update needs an agent module with web search. The agent module that is set has none';
  if (deps.provider === undefined) return 'There is no best-practices provider (adapter none), so there is nothing to update';
  if (deps.provider.writable === false) return 'The best-practices source is read only, so it cannot be updated. Set bestPracticesLibrary.dir to a folder that can be written';
  return undefined;
}

/** The newest version line of a technology in the library, or `undefined` when the library does not have it. */
async function newestLineOf(provider: Provider, refs: LibraryFileRef[], technology: string): Promise<string | undefined> {
  const indexRef = refs.find((ref) => ref.technology === technology && ref.file === 'index.md');
  const index = indexRef === undefined ? undefined : parseIndex((await readStored(provider, indexRef)) ?? '');
  return index === undefined ? undefined : newestLine(index);
}

async function update(deps: BestPracticesCommandDeps, args: string[], io: CommandIo): Promise<number> {
  const parsed = parseUpdateArgs(args);
  const refusal = updateRefusal(deps);
  if (refusal !== undefined || deps.provider === undefined) {
    io.err(refusal ?? 'There is no best-practices provider (adapter none), so there is nothing to update');
    return 2;
  }
  // A version line belongs to one technology, so `--all` takes no `--version`.
  if (parsed.all ? parsed.version !== undefined : parsed.technology === undefined) {
    io.err('Usage: railhand best-practices update <technology> [--version <line>] | --all');
    return 2;
  }
  const refs = await deps.provider.list();
  const names = parsed.all ? [...new Set(refs.map((ref) => ref.technology))].sort() : [parsed.technology ?? ''];
  let code = 0;
  for (const technology of names) {
    if (deps.signal?.aborted === true) break;
    const line = parsed.version ?? (await newestLineOf(deps.provider, refs, technology));
    if (line === undefined) {
      io.err(`${technology} is not in the library yet. Give the version line with --version`);
      return 2;
    }
    code = Math.max(code, await updateOne(deps, deps.provider, technology, line, io));
  }
  return code;
}

/**
 * `railhand best-practices <status|update>` (FR-510). `status` only reads files. `update` runs only in local mode, with an
 * agent that has web search, and does not use the work folder or its lock.
 */
export async function bestPracticesCommand(args: string[], deps: BestPracticesCommandDeps, io: CommandIo): Promise<number> {
  const [sub, ...rest] = args;
  if (sub === 'status') return status(deps, io);
  if (sub === 'update') return update(deps, rest, io);
  io.err('Usage: railhand best-practices <status|update>');
  return 2;
}
