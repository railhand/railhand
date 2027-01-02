import type { FakeHttpReply, FakeHttpRoute, RecordedRequest } from '@railhand/core-testkit';
import { jiraIssueRoutes } from './fake-jira-issues.ts';

export interface FakeComment {
  id: string;
  author: { accountId: string; displayName: string };
  body: unknown;
  created: string;
}

export interface FakeLink {
  id: string;
  blocker: string;
  blocked: string;
}

export interface FakeAttachment {
  id: string;
  filename: string;
  content: string;
}

export interface FakeIssue {
  key: string;
  id: string;
  summary: string;
  description: unknown;
  type: { id: string; name: string; subtask: boolean };
  status: { id: string; name: string };
  labels: string[];
  parent?: string;
  comments: FakeComment[];
  properties: Map<string, unknown>;
  attachments: FakeAttachment[];
  changelogAdder?: string;
  /** The entries of the change log, oldest first. Default: one entry in which `changelogAdder` adds the label. */
  changelog?: { author: string; from: string; to: string }[];
  /** The account ID of the assignee. */
  assignee?: string;
}

export const STATUSES: Record<string, string> = {
  'To Do': '1',
  'In Progress': '3',
  'Ready for Review': '10',
  BLOCKED: '11',
  Done: '12',
  'Ready for Development': '13',
  'Ready for Testing': '14',
  Closed: '15',
  'Needs Refinement': '16',
  Refined: '17',
  'Spec Review': '18',
};

const PRIORITIES = ['Blocker', 'Highest', 'High', 'Medium', 'Low', 'Lowest'].map((name, index) => ({ id: String(index + 1), name }));

export const ok = (json: unknown, status = 200): FakeHttpReply => ({ status, json });
export const notFound = (): FakeHttpReply => ok({ errorMessages: ['Issue does not exist or you do not have permission to see it.'], errors: {} }, 404);

/**
 * A small stateful fake of the Jira Cloud REST calls that the contracts need. It is written by hand from the
 * public API documentation and keeps everything in memory.
 */
export class FakeJira {
  readonly issues = new Map<string, FakeIssue>();
  readonly links: FakeLink[] = [];
  counter = 100;
  /** Statuses that no transition leads to (for a test of a missing transition). */
  blockedTargets = new Set<string>();
  /** Statuses that exist in the project. Default: all. */
  projectStatuses: string[] = Object.keys(STATUSES).filter((name) => name !== 'Needs Refinement' && name !== 'Refined' && name !== 'Spec Review');
  uploadLimit = 1_000_000;
  /** The number of comments and of change log entries that one answer holds, to test paging. */
  pageSize = 100;
  /** Permissions that `mypermissions` denies. */
  denied = new Set<string>();

  readonly accountId: string;

  constructor(accountId = 'jdoe') {
    this.accountId = accountId;
  }

  /** Adds an issue that has the label of the orchestrator and no property: a start request. `adder` is also the assignee. */
  addStart(key: string, summary = 'Add discount endpoint', adder = this.accountId): FakeIssue {
    return this.addIssue({ key, summary, labels: ['railhand'], changelogAdder: adder, assignee: adder });
  }

  addIssue(input: Partial<FakeIssue> & { key: string }): FakeIssue {
    const issue: FakeIssue = {
      id: String(this.counter++),
      summary: input.key,
      description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Details of the story.' }] }] },
      type: { id: '10001', name: 'Story', subtask: false },
      status: { id: '1', name: 'To Do' },
      labels: [],
      comments: [],
      properties: new Map(),
      attachments: [],
      ...input,
    };
    this.issues.set(issue.key, issue);
    return issue;
  }

  setStatus(key: string, name: string): void {
    const issue = this.issues.get(key);
    if (issue !== undefined) issue.status = { id: STATUSES[name] ?? '99', name };
  }

  issueJson(issue: FakeIssue): object {
    const links = this.links.flatMap((link): object[] => {
      const type = { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
      if (link.blocked === issue.key) return [{ id: link.id, type, inwardIssue: { key: link.blocker, fields: { summary: link.blocker } } }];
      if (link.blocker === issue.key) return [{ id: link.id, type, outwardIssue: { key: link.blocked, fields: { summary: link.blocked } } }];
      return [];
    });
    return {
      id: issue.id,
      key: issue.key,
      fields: {
        summary: issue.summary,
        description: issue.description,
        issuetype: issue.type,
        status: issue.status,
        priority: PRIORITIES[3],
        reporter: { accountId: this.accountId, displayName: 'Jane Doe', emailAddress: 'jdoe@yourcompany.example' },
        assignee: issue.assignee === undefined ? null : { accountId: issue.assignee },
        labels: issue.labels,
        attachment: issue.attachments.map((file) => ({ id: file.id, filename: file.filename, mimeType: 'text/plain', size: file.content.length })),
        issuelinks: links,
        subtasks: [...this.issues.values()].filter((child) => child.parent === issue.key).map((child) => ({ key: child.key })),
        updated: '2026-10-28T10:00:00.000+0000',
        ...(issue.parent === undefined ? {} : { parent: { key: issue.parent } }),
      },
    };
  }

  /** Finds the issue of a request, or makes an empty one for a property write (so the state store contract can save any key). */
  issueOf(request: RecordedRequest): FakeIssue | undefined {
    return this.issues.get(request.params.key ?? '');
  }

  routes(): FakeHttpRoute[] {
    return [
      { method: 'GET', path: '/rest/api/3/myself', json: { accountId: this.accountId, displayName: 'Jane Doe', emailAddress: 'jdoe@yourcompany.example', timeZone: 'Europe/Berlin' } },
      { method: 'GET', path: '/rest/api/3/priority', json: PRIORITIES },
      { method: 'GET', path: '/rest/api/3/user/search', reply: (request) => ok(request.query.query === 'jdoe@yourcompany.example' ? [{ accountId: this.accountId, displayName: 'Jane Doe', emailAddress: 'jdoe@yourcompany.example' }] : []) },
      { method: 'GET', path: '/rest/api/3/attachment/meta', reply: () => ok({ enabled: true, uploadLimit: this.uploadLimit }) },
      ...jiraIssueRoutes(this),
    ];
  }
}
