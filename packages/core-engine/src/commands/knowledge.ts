import { mkdir, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { errorMessage, isOrchError } from '@railhand/core-api';
import type { Clock, CommandIo, TrackerUser } from '@railhand/core-api';
import type { CoreConfig } from '../config/core-schema.ts';
import { KnowledgeStore, timeLabel } from '../knowledge/files.ts';
import { isFresh, parseDuration } from '../knowledge/freshness.ts';
import { inputsHashOf, readInventory } from '../knowledge/inventory.ts';
import { isoSeconds, knowledgeDirOf, KIND_CATEGORIES } from '../knowledge/kinds.ts';
import { knownRepositories } from '../knowledge/repositories.ts';
import type { KnowledgeService } from '../knowledge/service.ts';
import { isDir } from '../platform/files.ts';
import { CORE_KINDS } from '../knowledge/types.ts';
import type { PrepareResult, RepoRef } from '../knowledge/types.ts';
import type { KeyedMutex } from '../work/keyed-mutex.ts';

/** What the `knowledge` commands need. `service` and `resolveRepo` are only used by `refresh`. */
export interface KnowledgeCommandDeps {
  workDir: string;
  config: { knowledge: Pick<CoreConfig['knowledge'], 'ttl' | 'maxFileKb'> };
  clock: Clock;
  service?: KnowledgeService;
  /** Finds the repository by the folder name. */
  resolveRepo?(name: string): Promise<RepoRef | undefined>;
  /** The person who gets the approval question. */
  owner: TrackerUser;
  /** The lock per repository that the knowledge step uses, so `clear` waits for a running step. */
  mutex?: KeyedMutex;
  /** Aborted at SIGINT, SIGTERM, a stop or the kill switch. It stops the agent runs of `refresh`. */
  signal?: AbortSignal;
}

async function describeCore(deps: KnowledgeCommandDeps, repository: string, io: CommandIo): Promise<void> {
  const dir = knowledgeDirOf(deps.workDir, repository);
  const store = new KnowledgeStore(dir);
  const inventory = await readInventory(dir);
  const ttl = deps.config.knowledge.ttl;
  for (const kind of CORE_KINDS) {
    const file = await store.read(`${kind}.md`);
    if (file?.meta === undefined) {
      io.out(`  ${kind}.md  missing`);
      continue;
    }
    const meta = file.meta;
    let state = 'freshness unknown (no inventory)';
    if (inventory !== undefined) {
      const fresh = isFresh(meta, ttl, inputsHashOf(inventory, KIND_CATEGORIES[kind]), deps.clock.now());
      const until = isoSeconds(new Date(Date.parse(meta.validated) + parseDuration(ttl)));
      const expiredBy = Date.parse(meta.validated) + parseDuration(ttl) > deps.clock.now().getTime() ? 'inputs changed' : 'ttl';
      state = fresh ? `fresh until ${until}` : `expired (${expiredBy})`;
    }
    io.out(`  ${kind}.md  updated ${meta.updated}  validated ${meta.validated}  ${state}`);
  }
}

async function describeRest(deps: KnowledgeCommandDeps, repository: string, io: CommandIo): Promise<void> {
  const store = new KnowledgeStore(knowledgeDirOf(deps.workDir, repository));
  for (const tech of await store.listBestPractices()) {
    const file = await store.read(`best-practices/${tech}.md`);
    const files = file?.meta?.libraryFiles?.length ?? 0;
    io.out(`  best-practices/${tech}.md  updated ${file?.meta?.updated ?? 'unknown'}  merged from ${String(files)} library file(s)`);
  }
  const overrides = await store.read('overrides.md');
  if (overrides !== undefined) io.out('  overrides.md  present (written by people, never changed by the orchestrator)');
}

async function show(deps: KnowledgeCommandDeps, args: string[], io: CommandIo): Promise<number> {
  const named = args[0];
  const names = named === undefined ? await knownRepositories(deps.workDir) : [named];
  if (named !== undefined && !(await isDir(knowledgeDirOf(deps.workDir, named)))) {
    io.err(`No knowledge for repository ${named}`);
    return 2;
  }
  if (names.length === 0) io.out('No repository has knowledge yet');
  for (const repository of names) {
    io.out(repository);
    await describeCore(deps, repository, io);
    await describeRest(deps, repository, io);
  }
  return 0;
}

/** Moves a JSON state file to `history/` with the time in its name. Gives false when the file does not exist. */
async function archiveJson(store: KnowledgeStore, name: string, now: string): Promise<boolean> {
  const file = join(store.dir, name);
  if (!(await stat(file).then(() => true, () => false))) return false;
  await mkdir(store.historyDir, { recursive: true });
  await rename(file, join(store.historyDir, `${name.replace(/\.json$/, '')}-${timeLabel(now)}.json`));
  return true;
}

/** `clear` waits for a running knowledge step of the repository, else the step would write the old files again. */
function clear(deps: KnowledgeCommandDeps, args: string[], io: CommandIo): Promise<number> {
  const [repository] = args;
  if (deps.mutex === undefined || repository === undefined) return clearFiles(deps, args, io);
  return deps.mutex.run(repository, () => clearFiles(deps, args, io));
}

/**
 * Moves each file except `overrides.md` to `history/` (AC-510.1). The approval of the profile and the profile check state go too,
 * so after `clear` the owner approves the commands again (D-20).
 */
async function clearFiles(deps: KnowledgeCommandDeps, args: string[], io: CommandIo): Promise<number> {
  const repository = args[0];
  if (repository === undefined) {
    io.err('Usage: railhand knowledge clear <repository>');
    return 2;
  }
  const dir = knowledgeDirOf(deps.workDir, repository);
  if (!(await isDir(dir))) {
    io.err(`No knowledge for repository ${repository}`);
    return 2;
  }
  const store = new KnowledgeStore(dir);
  const now = isoSeconds(deps.clock.now());
  const names = [...CORE_KINDS.map((kind) => `${kind}.md`), ...(await store.listBestPractices()).map((tech) => `best-practices/${tech}.md`)];
  let moved = 0;
  for (const name of names) {
    if ((await store.read(name)) === undefined) continue;
    await store.archive(name, now);
    moved += 1;
  }
  for (const name of ['inventory.json', 'approvals.json', 'profile-check.json']) {
    if (await archiveJson(store, name, now)) moved += 1;
  }
  io.out(`Moved ${String(moved)} file(s) of ${repository} to ${store.historyDir}. overrides.md stays`);
  return 0;
}

/** Runs the forced knowledge step of `refresh`. `undefined` when it failed or was stopped, after the reason was printed. */
async function prepareNow(deps: KnowledgeCommandDeps, repo: RepoRef, name: string, io: CommandIo): Promise<PrepareResult | undefined> {
  const { service, signal } = deps;
  const stopped = (): boolean => signal?.aborted === true;
  try {
    // The key `knowledge-<repo>` is not a story, so a blocked reason must not tell a person to resume it.
    const flags = { force: true, nextStep: `run again: railhand knowledge refresh ${name}`, ...(signal === undefined ? {} : { signal }) };
    const result = await service?.prepare(repo, { key: `knowledge-${name}`, owner: deps.owner }, flags);
    // A stopped run gives no result that counts.
    if (!stopped()) return result;
  } catch (error) {
    // An abort can end in any error, so only a run that was not stopped reports it.
    if (!stopped()) {
      if (!isOrchError(error)) throw error;
      io.err(errorMessage(error));
      return undefined;
    }
  }
  io.err(`The refresh of ${name} was stopped`);
  return undefined;
}

async function refresh(deps: KnowledgeCommandDeps, args: string[], io: CommandIo): Promise<number> {
  const name = args[0];
  if (name === undefined) {
    io.err('Usage: railhand knowledge refresh <repository>');
    return 2;
  }
  const repo = await deps.resolveRepo?.(name);
  if (repo === undefined || deps.service === undefined) {
    io.err(`The repository ${name} is not known`);
    return 2;
  }
  const result = await prepareNow(deps, repo, name, io);
  if (result === undefined) return 1;
  if (result.status === 'blocked') {
    io.err(`Blocked: ${result.reason}`);
    return 1;
  }
  if (result.status === 'needs-approval') {
    const question = result.round.questions[0];
    io.out(`The profile of ${name} needs the approval of the owner before its commands run. The next story posts this question:`);
    io.out(question?.context ?? '');
    return 0;
  }
  for (const warning of result.warnings) io.out(`Warning: ${warning}`);
  io.out(`Knowledge of ${name} is ready (${String(Object.keys(result.versions).length)} files)`);
  return 0;
}

/**
 * `railhand knowledge <refresh|show|clear>` (FR-510). `show` only reads files.
 * `refresh` and `clear` change files, so the CLI calls them with the work folder lock (AC-802.3).
 */
export async function knowledgeCommand(args: string[], deps: KnowledgeCommandDeps, io: CommandIo): Promise<number> {
  const [sub, ...rest] = args;
  if (sub === 'show') return show(deps, rest, io);
  if (sub === 'clear') return clear(deps, rest, io);
  if (sub === 'refresh') return refresh(deps, rest, io);
  io.err('Usage: railhand knowledge <refresh|show|clear> [<repository>]');
  return 2;
}
