import type { RoundAnswers, StoryRecord, TrackerUser } from '@railhand/core-api';
import { sourceDirOf } from '../knowledge/kinds.ts';
import type { KnowledgeService } from '../knowledge/service.ts';
import type { KnowledgeGit, StoryRef } from '../knowledge/types.ts';
import { isDir } from '../platform/files.ts';
import type { KeyedMutex } from '../work/keyed-mutex.ts';
import type { RepoSources } from './repo-sources.ts';
import type { KnowledgeAnswer, KnowledgeCallOptions, KnowledgeResult, KnowledgeStep } from './services.ts';

/** What `ensureSource` needs. The mutex is the one of the knowledge service, so a sync never runs during a knowledge step of the repository. */
export interface SourceClones {
  git: KnowledgeGit;
  mutex: KeyedMutex;
  cloneRoot: string;
}

function storyRef(story: StoryRecord): StoryRef {
  return { key: story.key, owner: { id: story.owner, name: story.owner } };
}

/**
 * The `KnowledgeStep` of the executor on top of `KnowledgeService` (T-09). It finds the repository (folder name, source,
 * default branch, git auth) and turns the result of `prepare` and `answer` into the small result types of the workflow.
 */
export class KnowledgeAdapter implements KnowledgeStep {
  readonly #service: KnowledgeService;
  readonly #sources: RepoSources;
  readonly #clones: SourceClones | undefined;

  constructor(service: KnowledgeService, sources: RepoSources, clones?: SourceClones) {
    this.#service = service;
    this.#sources = sources;
    this.#clones = clones;
  }

  async ensureSource(repository: string, signal?: AbortSignal): Promise<void> {
    const clones = this.#clones;
    if (clones === undefined) return;
    const repo = await this.#sources.knowledgeRepo(repository);
    const dir = sourceDirOf(clones.cloneRoot, repo.sourceKey ?? repo.name);
    await clones.mutex.run(repo.name, async () => {
      if (!(await isDir(dir))) await clones.git.sync(repo, dir, signal);
    });
  }

  async prepare(repository: string, story: StoryRecord, options: KnowledgeCallOptions = {}): Promise<KnowledgeResult> {
    const result = await this.#service.prepare(await this.#sources.knowledgeRepo(repository), storyRef(story), options.signal === undefined ? {} : { signal: options.signal });
    if (result.status === 'ready') return { status: 'ready', versions: result.versions, warnings: result.warnings };
    return result;
  }

  async answer(repository: string, story: StoryRecord, answers: RoundAnswers, user: TrackerUser): Promise<KnowledgeAnswer> {
    return this.#service.answer(await this.#sources.knowledgeRepo(repository), storyRef(story), answers, user);
  }
}
