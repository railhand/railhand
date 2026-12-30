import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parseRepoRef } from '@railhand/core-api';
import type { RepoRef } from '@railhand/core-api';
import { sourceDirOf } from '../knowledge/kinds.ts';
import { parseDocument, renderDocument } from '../knowledge/frontmatter.ts';
import { atomicWrite, readOptional } from '../platform/files.ts';
import { workPaths } from '../work/layout.ts';
import { cloneKey } from './clones.ts';

/** The name of the file that keeps the folder name of a repository (AC-803.5). */
export const REPOSITORY_FILE = 'repository.md';

/** The Obsidian links of `repository.md` to the knowledge files (AC-803.6). */
export function repositoryBody(name: string, repository: string, sourceLink = 'source/README'): string {
  const files = ['profile', 'standards', 'limitations', 'glossary', 'overrides'];
  const links = files.map((file) => `- [[knowledge/${file}]]`).join('\n');
  return `# ${name}\n\nRepository \`${repository}\`.\n\nKnowledge files:\n\n${links}\n\nSource clone: [[${sourceLink}]]\n`;
}

/**
 * The folder names of the repositories in `<workDir>/repos/` (AC-803.5). The name is the repository name of the remote.
 * When another repository already uses the name, the owner is the prefix (`team-b--common-lib`), then the host too.
 * Names are compared without letter case, because the file systems of macOS and Windows do not see it.
 * The name is saved in `repository.md` and never changes, so a restart keeps it.
 */
export class RepoNames {
  readonly #workDir: string;
  readonly #cloneRoot: string;
  readonly #byRepository = new Map<string, string>();
  /** The used folder names in lower case. */
  readonly #used = new Set<string>();

  constructor(workDir: string, cloneRoot: string) {
    this.#workDir = workDir;
    this.#cloneRoot = cloneRoot;
  }

  /** Reads the saved names of all repositories. */
  async load(): Promise<void> {
    const reposDir = workPaths(this.#workDir).reposDir;
    for (const folder of (await readdir(reposDir).catch(() => [] as string[])).sort()) {
      const text = await readOptional(join(reposDir, folder, REPOSITORY_FILE));
      const repository = text === undefined ? undefined : parseDocument(text)?.data.repository;
      this.#used.add(folder.toLowerCase());
      if (typeof repository === 'string') this.#byRepository.set(repository, folder);
    }
  }

  /**
   * The folder name of a repository (`host:owner/name`). A repository without a saved name gets the plain name, or,
   * when another repository has that folder, the name that `assign` would give. So it never reads the files of another one.
   */
  folderOf(repository: string): string {
    const known = this.#byRepository.get(repository);
    if (known !== undefined) return known;
    const ref = parseRepoRef(repository);
    if (ref === undefined) return repository;
    const plain = ref.name.toLowerCase();
    const taken = [...this.#byRepository.values()].some((name) => name.toLowerCase() === plain);
    return taken ? this.#freeName(ref) : ref.name;
  }

  /** The first free name: the name, `owner--name`, `host--owner--name`, then the last one with a number. */
  #freeName(ref: RepoRef): string {
    const long = cloneKey(ref);
    const isFree = (name: string): boolean => !this.#used.has(name.toLowerCase());
    const found = [ref.name, `${ref.owner}--${ref.name}`, long].find(isFree);
    if (found !== undefined) return found;
    let number = 2;
    while (!isFree(`${long}--${String(number)}`)) number += 1;
    return `${long}--${String(number)}`;
  }

  /** The repository (`host:owner/name`) of a folder name, or `undefined` when no repository has this folder. */
  repositoryOf(folder: string): string | undefined {
    return [...this.#byRepository].find(([, name]) => name === folder)?.[0];
  }

  /** Gives the repository its name and writes `repository.md` when the name is new. Returns the folder name. */
  async assign(repository: string, remote?: string): Promise<string> {
    const known = this.#byRepository.get(repository);
    if (known !== undefined) return known;
    const ref = parseRepoRef(repository);
    if (ref === undefined) return repository;
    const name = this.#freeName(ref);
    this.#used.add(name.toLowerCase());
    this.#byRepository.set(repository, name);
    const data = { type: 'repository', repository, name, ...(remote === undefined ? {} : { remote }) };
    const sourceLink = relative(join(workPaths(this.#workDir).repoDir(name)), join(sourceDirOf(this.#cloneRoot, cloneKey(ref)), 'README.md')).replaceAll('\\', '/');
    await atomicWrite(join(workPaths(this.#workDir).repoDir(name), REPOSITORY_FILE), renderDocument(data, repositoryBody(name, repository, sourceLink)));
    return name;
  }
}
