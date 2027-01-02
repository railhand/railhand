import { rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { errorMessage, parseRepoRef } from '@railhand/core-api';
import type { Clock, CodeHost, LocatedRepo, ModuleLogger, RepoRef, RunMode } from '@railhand/core-api';
import { repositoryNormalizer } from '../engine/repo-resolve.ts';
import { safeGit } from '../platform/safe-git.ts';
import { safeSegment } from '../work/layout.ts';
import { Clones, cloneKey } from './clones.ts';
import { findByOrigin } from './folders.ts';
import { repositoriesOfFolder } from './local-folders.ts';
import { storyDeclarations } from './story-text.ts';
import type { StoryDeclarations } from './story-text.ts';

/** At most this many folders and this many repositories of one story are used (AC-808.14). */
const MAX_DECLARED = 5;

/** What the repositories that a story names need. */
export interface StoryRepositoriesOptions {
  /** The managed clone root (AC-803.7). */
  cloneRoot: string;
  workDir: string;
  mode: RunMode;
  hosts: readonly CodeHost[];
  /** `repositories.catalog`. */
  catalog: Record<string, string>;
  clock: Clock;
  logger?: ModuleLogger;
  /** For the tests. Default: the home folder of the user. */
  home?: string;
}

/** The repositories of one story. */
export interface StoryResolution {
  /** The repositories that the story names itself, by a link or by their folder. The agent gets their README and file list. */
  direct: LocatedRepo[];
  /** The repositories inside a folder that the story names. One of them is read when the requirements name it. */
  listed: LocatedRepo[];
  /** One line for each value that gives no repository. */
  notes: string[];
}

/** A repository of the user that a story names is always read as it is, with no `git` command that changes it (AC-808.12). */
function asItIs(path: string): LocatedRepo {
  return { name: basename(path), path, origin: 'local', readFromRemote: false };
}

/** GitHub does not look at the case of an owner or a name. */
function sameRepository(repo: RepoRef, written: string | undefined): boolean {
  return `${repo.hostId}:${repo.owner}/${repo.name}`.toLowerCase() === written?.toLowerCase();
}

/**
 * The related repositories that the text of a story names (FR-808). A local folder is used only in the mode `local`. A link
 * gives a shallow clone that belongs to the story: `<clone root>/.related/<story key>/`, and `remove` deletes it. A clone URL
 * and a token come from the configured code host of the link, never from the text of the story.
 */
export class StoryRepositories {
  readonly #options: StoryRepositoriesOptions;
  readonly #normalize: (value: string) => string | undefined;
  /** One cache for each story, so two parts of a story never write one clone at the same time. */
  readonly #clones = new Map<string, Clones>();

  constructor(options: StoryRepositoriesOptions) {
    this.#options = options;
    this.#normalize = repositoryNormalizer(options.catalog, options.hosts);
  }

  declarationsOf(description: string): StoryDeclarations {
    return storyDeclarations(description, (url) => this.#options.hosts.some((host) => host.parseRepositoryUrl(url) !== undefined));
  }

  /** Opens the folders and clones the links of a story. `target` is the target repository, which is not a related one. */
  async resolve(storyKey: string, declarations: StoryDeclarations, target?: string): Promise<StoryResolution> {
    const result: StoryResolution = { direct: [], listed: [], notes: [] };
    await this.#addFolders(result, declarations.folders);
    await this.#addLinks(result, storyKey, declarations.repositories, target);
    for (const note of result.notes) this.#options.logger?.warn('A related repository of a story is not used', { storyKey, reason: note });
    return result;
  }

  /** The repository of a folder of the story with this folder name or this repository name of `origin`. */
  async findByName(repositories: readonly LocatedRepo[], name: string): Promise<LocatedRepo | undefined> {
    const named = repositories.find((repo) => repo.name === name);
    if (named !== undefined) return named;
    const path = await findByOrigin(repositories.map((repo) => repo.path), name, (args, cwd) => safeGit(args, { cwd }));
    return repositories.find((repo) => repo.path === path);
  }

  /** Deletes the clones of a story. The folders of the user stay. */
  async remove(storyKey: string): Promise<void> {
    this.#clones.delete(storyKey);
    await rm(this.#storyFolder(storyKey), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  #storyFolder(storyKey: string): string {
    return join(this.#options.cloneRoot, '.related', safeSegment(storyKey));
  }

  async #addFolders(result: StoryResolution, folders: readonly string[]): Promise<void> {
    const guard = { home: this.#options.home ?? homedir(), forbidden: [this.#options.workDir, this.#options.cloneRoot] };
    for (const [index, folder] of folders.entries()) {
      // Server modes work for many people, so a text must not choose a folder of the server (AC-808.9).
      if (this.#options.mode !== 'local') result.notes.push(`${folder}: not opened, a story can name a local folder only in the mode local`);
      else if (index >= MAX_DECLARED) result.notes.push(`${folder}: skipped, a story can name at most ${String(MAX_DECLARED)} folders`);
      else {
        const found = await repositoriesOfFolder(folder, guard);
        if ('refused' in found) result.notes.push(`${folder}: not opened, ${found.refused}`);
        else (found.isRepository ? result.direct : result.listed).push(...found.repositories.map(asItIs));
      }
    }
  }

  async #addLinks(result: StoryResolution, storyKey: string, values: readonly string[], target: string | undefined): Promise<void> {
    const seen = new Set<string>();
    for (const value of values) {
      const ref = parseRepoRef(this.#normalize(value) ?? '');
      const host = this.#options.hosts.find((entry) => entry.hostId === ref?.hostId);
      if (ref === undefined || host === undefined) {
        result.notes.push(`${value}: not cloned, it is not a repository of a configured code host`);
        continue;
      }
      const key = cloneKey(ref).toLowerCase();
      if (seen.has(key) || sameRepository(ref, target)) continue;
      seen.add(key);
      if (seen.size > MAX_DECLARED) {
        result.notes.push(`${value}: skipped, a story can name at most ${String(MAX_DECLARED)} repositories`);
        continue;
      }
      const clone = await this.#clone(storyKey, host, ref);
      if (clone === undefined) result.notes.push(`${value}: not available, the clone failed`);
      else result.direct.push(clone);
    }
  }

  async #clone(storyKey: string, host: CodeHost, repo: RepoRef): Promise<LocatedRepo | undefined> {
    const { clock, logger } = this.#options;
    const clones = this.#clones.get(storyKey) ?? new Clones({ cloneRoot: this.#storyFolder(storyKey), clock, ...(logger === undefined ? {} : { logger }) });
    this.#clones.set(storyKey, clones);
    try {
      const info = await host.repoInfo(repo);
      const gitEnv = await host.gitAuthEnv(repo);
      const path = await clones.use({ name: cloneKey(repo), cloneUrl: info.cloneUrl, defaultBranch: info.defaultBranch, gitEnv });
      return { name: repo.name, path, repo, origin: 'clone', defaultBranch: info.defaultBranch, readFromRemote: false };
    } catch (error) {
      logger?.warn('The repository of a story link could not be cloned', { storyKey, repository: `${repo.owner}/${repo.name}`, error: errorMessage(error) });
      return undefined;
    }
  }
}
