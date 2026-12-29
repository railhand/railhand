import { OrchError, parseRepoRef } from '@railhand/core-api';
import type { CodeHost } from '@railhand/core-api';
import type { RepoRef as KnowledgeRepoRef } from '../knowledge/types.ts';
import { cloneKey } from '../repos/clones.ts';
import type { RepoNames } from '../repos/names.ts';

/** What `RepoSources` needs. */
export interface RepoSourcesOptions {
  /** The code host of a host ID. */
  codeHost(hostId: string): CodeHost | undefined;
  names: RepoNames;
}

/**
 * Where the code of a repository comes from (AC-803.2): always the clone URL of the code host, never a local copy,
 * so a new branch starts from the current default branch of the remote.
 * It gives the knowledge step its repository and gives each repository its folder name in `repos/` (AC-803.5).
 */
export class RepoSources {
  readonly #options: RepoSourcesOptions;

  constructor(options: RepoSourcesOptions) {
    this.#options = options;
  }

  /** The repository for the knowledge step. */
  async knowledgeRepo(repository: string): Promise<KnowledgeRepoRef> {
    const ref = parseRepoRef(repository);
    const host = ref === undefined ? undefined : this.#options.codeHost(ref.hostId);
    if (ref === undefined || host === undefined) throw new OrchError('permanent', `No code host is configured for the repository ${repository}. Write it as https://<host>/<owner>/<name>, <code host id>:<owner>/<name> or a key of repositories.catalog.`, { system: 'code-host' });
    const info = await host.repoInfo(ref);
    await this.#options.names.assign(repository, info.cloneUrl);
    const gitEnv = await host.gitAuthEnv(ref);
    return {
      name: this.#options.names.folderOf(repository),
      sourceKey: cloneKey(ref),
      sourceUrl: info.cloneUrl,
      remoteUrl: info.cloneUrl,
      defaultBranch: info.defaultBranch,
      gitEnv,
    };
  }
}
