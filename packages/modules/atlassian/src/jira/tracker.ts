import type {
  Attachment,
  ExpectedStatus,
  Issue,
  IssueTracker,
  PartState,
  QuestionRound,
  RoundAnswers,
  Signal,
  StartRequest,
  StoryState,
  SubTaskInput,
  SubTaskRef,
  TrackerMessage,
  TrackerUser,
} from '@railhand/core-api';
import { attach } from './attachments.ts';
import { setBlockedBy } from './links.ts';
import { postMessage, postQuestions, readAnswers } from './messages.ts';
import { findStarts, listChanged } from './polling.ts';
import { PROPERTY, readTracked, writeProperty, type StoryProperty } from './properties.ts';
import { readFields, readIssue } from './read.ts';
import type { JiraSession } from './session.ts';
import { readSignals, setStatus } from './status.ts';
import { closeSubTask, upsertSubTask } from './subtasks.ts';
import { issuePath } from './types.ts';

/** The searches leave out sub-tasks (AC-1802.8), so a sub-task that starts as a story would never be worked on. */
async function refuseSubTask(session: JiraSession, key: string): Promise<void> {
  const issue = await readFields(session, key, 'issuetype');
  if (issue.fields.issuetype?.subtask !== true) return;
  throw session.ctx.error('permanent', `${key} is a sub-task, so it cannot be started as a story. Start its parent story.`, { key });
}

/** The `IssueTracker` of Jira Cloud (adapter `jira`). Each method is in its own file and uses the shared session. */
export class JiraTracker implements IssueTracker {
  readonly session: JiraSession;

  constructor(session: JiraSession) {
    this.session = session;
  }

  findStarts(): Promise<StartRequest[]> {
    return findStarts(this.session);
  }

  /**
   * Writes the issue property with the owner. From now on the issue is a tracked story and no longer a start.
   * An explicit start sets the flag `added` (AC-1801.31) and adds the label, because every poll searches by the label.
   * A story that has a record keeps it: only the flag changes. An explicit start of a sub-task is refused.
   */
  async acceptStart(req: StartRequest): Promise<string> {
    const key = req.key ?? req.ref;
    if (req.explicit === true) await refuseSubTask(this.session, key);
    const current = await readTracked(this.session, key);
    const story = current?.kind === 'story' ? current : undefined;
    const added = req.explicit === true || story?.added === true;
    const base: StoryProperty = story?.record === undefined ? { schemaVersion: 1, kind: 'story', owner: req.owner } : story;
    const property: StoryProperty = { ...base, ...(added ? { added } : {}) };
    await writeProperty(this.session, key, PROPERTY, property);
    this.session.tracked.set(key, { kind: 'story', owner: property.owner, recorded: property.record !== undefined, added });
    // The property comes first, so no other orchestrator takes the issue when the label makes it visible.
    if (req.explicit === true) await this.session.client.json('jira', 'PUT', issuePath(key), { body: { update: { labels: [{ add: this.session.jira.label }] } } });
    return key;
  }

  listChanged(sinceIso: string | undefined): Promise<string[]> {
    return listChanged(this.session, sinceIso);
  }

  readIssue(key: string): Promise<Issue> {
    return readIssue(this.session, key);
  }

  readSignals(key: string, expected: ExpectedStatus): Promise<Signal[]> {
    return readSignals(this.session, key, expected);
  }

  setStatus(key: string, target: StoryState | PartState): Promise<ExpectedStatus> {
    return setStatus(this.session, key, target);
  }

  postMessage(key: string, message: TrackerMessage): Promise<{ id: string }> {
    return postMessage(this.session, key, message);
  }

  postQuestions(key: string, round: QuestionRound): Promise<void> {
    return postQuestions(this.session, key, round);
  }

  readAnswers(key: string, round: number): Promise<RoundAnswers | undefined> {
    return readAnswers(this.session, key, round);
  }

  upsertSubTask(storyKey: string, part: SubTaskInput): Promise<SubTaskRef> {
    return upsertSubTask(this.session, storyKey, part);
  }

  closeSubTask(key: string): Promise<void> {
    return closeSubTask(this.session, key);
  }

  setBlockedBy(key: string, blockedBy: string[]): Promise<void> {
    return setBlockedBy(this.session, key, blockedBy);
  }

  attach(key: string, files: Attachment[]): Promise<void> {
    return attach(this.session, key, files);
  }

  findUserByEmail(email: string): Promise<TrackerUser | undefined> {
    return this.session.findUser(email);
  }

  currentUser(): Promise<TrackerUser> {
    return this.session.configuredUser();
  }
}
