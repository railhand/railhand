import type { ModuleContext, TrackerUser } from '@railhand/core-api';
import type { AtlassianClient } from '../client.ts';
import type { AtlassianConfig, JiraConfig } from '../config.ts';
import { priorityRank, type JiraPriority } from './priority.ts';
import { projectOf, resolveWorkflow, type JiraStatus, type ResolvedWorkflow } from './workflow.ts';
import { trackerUser, type JiraUser } from './types.ts';

/** The statuses of one issue type of a project (`GET /rest/api/3/project/{key}/statuses`). */
export interface ProjectIssueType {
  id: string;
  name: string;
  subtask: boolean;
  statuses: JiraStatus[];
}

/** What the adapter knows about a tracked issue, to save calls. */
export interface Tracked {
  kind: 'story' | 'part';
  owner?: string;
  storyKey?: string;
  /** The part number of a sub-task. */
  number?: number;
  /** For a story: true when its property has a record. `acceptStart` writes the property before the record. */
  recorded?: boolean;
  /** For a story: true when the owner added it by name. */
  added?: boolean;
}

/**
 * Keeps the promise of a read for later calls, but forgets it when the read fails.
 * Without this, one failed call would give the same error to every later call.
 */
function remember<T>(read: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () => {
    pending ??= read().catch((error: unknown) => {
      pending = undefined;
      throw error;
    });
    return pending;
  };
}

/** The shared state of the Jira adapters of one module instance: client, config and small caches. */
export class JiraSession {
  readonly client: AtlassianClient;
  readonly ctx: ModuleContext;
  readonly config: AtlassianConfig;
  /** Tracked issues that were seen with an `railhand` property. */
  readonly tracked = new Map<string, Tracked>();
  private readonly readMyself: () => Promise<JiraUser>;
  private readonly readConfiguredUser: () => Promise<TrackerUser>;
  private readonly readPriorities: () => Promise<JiraPriority[]>;
  private readonly statusCache = new Map<string, () => Promise<ProjectIssueType[]>>();

  constructor(client: AtlassianClient, ctx: ModuleContext, config: AtlassianConfig) {
    this.client = client;
    this.ctx = ctx;
    this.config = config;
    this.readMyself = remember(() => this.client.jira<JiraUser>('GET', '/rest/api/3/myself'));
    this.readConfiguredUser = remember(async () => {
      const email = this.config.atlassian.userEmail;
      if (email === undefined) return trackerUser(await this.myself());
      const user = await this.findUser(email);
      if (user === undefined) throw this.ctx.error('permanent', `No Jira user has the email ${email} (atlassian.userEmail).`);
      return user;
    });
    this.readPriorities = remember(() => this.client.jira<JiraPriority[]>('GET', '/rest/api/3/priority'));
  }

  get jira(): JiraConfig {
    return this.config.jira;
  }

  get siteUrl(): string {
    return this.config.atlassian.siteUrl.replace(/\/+$/, '');
  }

  workflowOf(issueKey: string): ResolvedWorkflow {
    return resolveWorkflow(this.config.jira, projectOf(issueKey));
  }

  /** The user of the credentials (`GET /rest/api/3/myself`). It also gives the time zone. */
  myself(): Promise<JiraUser> {
    return this.readMyself();
  }

  /** The account ID of the configured user: `atlassian.userEmail` when set, else the user of the credentials. */
  async configuredAccountId(): Promise<string> {
    return (await this.readConfiguredUser()).id;
  }

  /** The account that the polls are limited to: the configured one in `local` mode, else `undefined` (no limit). */
  async localAccountId(): Promise<string | undefined> {
    return this.ctx.mode === 'local' ? this.configuredAccountId() : undefined;
  }

  /** The Jira account of the configured person (AC-1810.3): `atlassian.userEmail` when set, else the user of the credentials. */
  configuredUser(): Promise<TrackerUser> {
    return this.readConfiguredUser();
  }

  /**
   * Searches a user by email with the Jira user search (AC-1810.1). Only an active Atlassian account counts, not an
   * `app` or `customer` account. The email must match (without case). One such user with a hidden email is also
   * accepted, because Jira finds it by its email, but does not show it.
   */
  async findUser(email: string): Promise<TrackerUser | undefined> {
    const users = (await this.client.jira<JiraUser[]>('GET', '/rest/api/3/user/search', { query: { query: email } })).filter((user) => (user.accountType ?? 'atlassian') === 'atlassian' && user.active !== false);
    const exact = users.find((user) => user.emailAddress?.toLowerCase() === email.toLowerCase());
    const hidden = users.length === 1 && users[0]?.emailAddress === undefined ? users[0] : undefined;
    const found = exact ?? hidden;
    return found === undefined ? undefined : trackerUser(found);
  }

  /** The priorities in the order of `GET /rest/api/3/priority`. */
  priorities(): Promise<JiraPriority[]> {
    return this.readPriorities();
  }

  /** The priority 1 to 5 of an issue field (AC-1810.2). A missing priority is 3. */
  async priorityOf(priority: { id: string; name: string } | null | undefined): Promise<number> {
    return priorityRank(await this.priorities(), priority);
  }

  /** The statuses of each issue type of a project. The answer is cached for the life of the module instance. */
  projectStatuses(project: string): Promise<ProjectIssueType[]> {
    let cached = this.statusCache.get(project);
    if (cached === undefined) {
      cached = remember(() => this.client.jira<ProjectIssueType[]>('GET', `/rest/api/3/project/${encodeURIComponent(project)}/statuses`));
      this.statusCache.set(project, cached);
    }
    return cached();
  }

  /** Forgets the cached statuses, so `check-workflow` reads fresh values. */
  forgetStatuses(): void {
    this.statusCache.clear();
  }
}
