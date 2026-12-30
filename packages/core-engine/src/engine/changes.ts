import { errorMessage } from '@railhand/core-api';
import type { Issue, StartRequest, TrackerUser } from '@railhand/core-api';
import type { Action } from '../workflow/actions.ts';
import { decideStart } from '../workflow/decide.ts';
import type { Engine } from './build.ts';
import { configuredTrackerUser } from './tracker-user.ts';

/**
 * The owner of a story that the poll found again. In local mode the tracker already keeps only the stories of the user
 * (a Jira account ID, or with `markdown` the `owner` of the story file), so the configured tracker account (`currentUser`) is the owner when the
 * tracker knows it. Else it is the reporter of the issue, then `user.name`.
 */
export function recoveredOwner(issue: Issue, trackerUser: TrackerUser | undefined, mode: string, userName: string | undefined): string {
  if (mode === 'local' && trackerUser !== undefined) return trackerUser.id;
  return issue.reporter?.id ?? userName ?? 'unknown';
}

/**
 * The poll of `IssueTracker.listChanged` (AC-1109.1, AC-1107.2, NFR-04). Each poll tick calls it with the time of the last good poll.
 * For the `markdown` tracker the call also archives finished stories and updates the file hashes. A key that the tracker
 * returns but the state store does not know is a start that the tracker took just before a crash, so the story gets its record
 * (the tracker accepts a start with a key again without a second write). A failed call is logged, and the next poll asks again
 * from the same time.
 */
export class ChangePoll {
  readonly #engine: Engine;
  #since: string | undefined;
  #trackerUser: TrackerUser | undefined;

  constructor(engine: Engine) {
    this.#engine = engine;
  }

  /** The time that the next call passes as `since`. `undefined` before the first good poll. */
  get since(): string | undefined {
    return this.#since;
  }

  async #user(): Promise<TrackerUser | undefined> {
    const { adapters } = this.#engine;
    this.#trackerUser ??= await configuredTrackerUser(adapters.tracker);
    return this.#trackerUser;
  }

  /** Polls once. Returns the number of stories that got a record. `only` keeps one story key. */
  async run(only?: string): Promise<number> {
    const { adapters, logger, options } = this.#engine;
    const startedAt = options.clock.now().toISOString();
    let keys: string[];
    try {
      keys = await adapters.tracker.listChanged(this.#since);
    } catch (error) {
      logger.warn('The tracker poll listChanged failed', { error: errorMessage(error) });
      return 0;
    }
    const { actions, ok } = await this.#recover([...new Set(keys)].filter((key) => only === undefined || key === only).sort());
    const report = await this.#engine.executor.execute(actions);
    if (ok && report.failedStories.length === 0) this.#since = startedAt;
    return actions.length;
  }

  async #recover(keys: readonly string[]): Promise<{ actions: Action[]; ok: boolean }> {
    const { adapters, logger, workflow, core, options } = this.#engine;
    const actions: Action[] = [];
    let ok = true;
    for (const key of keys) {
      try {
        if ((await adapters.state.load(key)) !== undefined) continue;
        const issue = await adapters.tracker.readIssue(key);
        const trackerUser = await this.#user();
        // The tracker gives the pull request of a story file as a link, for example a `pr-fix` story of `markdown`.
        const pullRequestUrl = issue.links.find((link) => link.relation === 'pull request')?.url;
        const request: StartRequest = { ref: key, key, title: issue.title, kind: issue.kind, owner: recoveredOwner(issue, trackerUser, options.mode, core.user.name), priority: issue.priority, ...(pullRequestUrl === undefined ? {} : { pullRequestUrl }) };
        actions.push(...decideStart({ request, issue, ...(trackerUser === undefined ? {} : { trackerUser }) }, workflow));
      } catch (error) {
        ok = false;
        logger.warn('A story from the tracker poll could not be read', { storyKey: key, error: errorMessage(error) });
      }
    }
    return { actions, ok };
  }
}
