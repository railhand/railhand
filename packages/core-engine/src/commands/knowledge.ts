import { mkdir, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isOrchError } from '@railhand/core-api';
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
import type { RepoRef } from '../knowledge/types.ts';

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
  /** Aborted at SIGINT or SIGTERM. It stops the agent runs of `refresh`. */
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

/**
 * Moves each file except `overrides.md` to `history/` (AC-510.1). The approval of the profile and the profile check state go too,
 * so after `clear` the owner approves the commands again (D-20).
 */
async function clear(deps: KnowledgeCommandDeps, args: string[], io: CommandIo): Promise<number> {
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
  let result;
  try {
    // The key `knowledge-<repo>` is not a story, so a blocked reason must not tell a person to resume it.
    const stop = deps.signal === undefined ? {} : { signal: deps.signal };
    result = await deps.service.prepare(repo, { key: `knowledge-${name}`, owner: deps.owner }, { force: true, nextStep: `run again: railhand knowledge refresh ${name}`, ...stop });
  } catch (error) {
    if (!isOrchError(error)) throw error;
    io.err(error.message);
    return 1;
  }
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
