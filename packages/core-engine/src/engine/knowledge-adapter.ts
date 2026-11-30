import type { RoundAnswers, StoryRecord, TrackerUser } from '@railhand/core-api';
import type { KnowledgeService } from '../knowledge/service.ts';
import type { StoryRef } from '../knowledge/types.ts';
import type { RepoSources } from './repo-sources.ts';
import type { KnowledgeAnswer, KnowledgeCallOptions, KnowledgeResult, KnowledgeStep } from './services.ts';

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

  constructor(service: KnowledgeService, sources: RepoSources) {
    this.#service = service;
    this.#sources = sources;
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
