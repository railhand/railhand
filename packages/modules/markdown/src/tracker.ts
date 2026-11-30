import type { IssueTracker } from '@railhand/core-api';
import type { Env } from './env.ts';
import { postMessage } from './messages.ts';
import type { MarkdownStateStore } from './state-store.ts';
import { closeSubTask, setBlockedBy, upsertSubTask } from './subtasks.ts';
import { acceptStart, addReviewRequest, addStartFile, findStarts } from './tracker-starts.ts';
import { pollStories } from './tracker-poll.ts';
import { readAnswers, readIssue, readSignals } from './tracker-read.ts';
import { attach, clearRequest, postQuestions, setStatus } from './tracker-write.ts';

/** The `IssueTracker` port with every optional method, and the commands that put a start file into the inbox. */
export interface MarkdownTracker extends Required<IssueTracker> {
  /** `railhand start <file>`: copies the file to `inbox/` with `status: ready` (AC-1102.4). Returns the new path. */
  startFromFile(file: string): Promise<string>;
  /** `railhand review <pr-url>`: makes an inbox file with `type: review` (AC-1102.4). Returns the new path. */
  startReview(url: string): Promise<string>;
}

/** `IssueTracker` on a folder of Markdown files (FR-1102 to FR-1110). */
export function createTracker(env: Env, state: MarkdownStateStore): MarkdownTracker {
  return {
    findStarts: () => findStarts(env),
    acceptStart: (req) => acceptStart(env, req),
    // The `since` value is not used. A story is changed when a person file differs from the values in `state.json`.
    listChanged: () => pollStories(env, state),
    readIssue: (key) => readIssue(env, state, key),
    readSignals: (key) => readSignals(env, key),
    setStatus: (key, target) => setStatus(env, state, key, target),
    postMessage: (key, message) => postMessage(env, key, message),
    postQuestions: (key, round) => postQuestions(env, key, round),
    readAnswers: (key, round) => readAnswers(env, key, round),
    async upsertSubTask(storyKey, part) {
      const ref = await upsertSubTask(env, storyKey, part);
      await env.overview.refresh();
      return ref;
    },
    async closeSubTask(key) {
      await closeSubTask(env, key);
      await env.overview.refresh();
    },
    setBlockedBy: (key, blockedBy) => setBlockedBy(env, key, blockedBy),
    attach: (key, files) => attach(env, key, files),
    // A folder of files has no user list, so no email is known.
    findUserByEmail: () => Promise.resolve(undefined),
    // The account of the configured person is the default owner of a story (AC-1110.4).
    currentUser: () => Promise.resolve({ id: env.config.owner, name: env.config.owner }),
    clearRequest: (key) => clearRequest(env, state, key),
    startFromFile: (file) => addStartFile(env, file),
    startReview: (url) => addReviewRequest(env, url),
  };
}
