import type { TrackerUser } from '@railhand/core-api';

/** The parts of the Jira REST answers that this module reads. */
export interface JiraUser {
  accountId: string;
  displayName?: string;
  emailAddress?: string;
  timeZone?: string;
  /** `atlassian` for a person. Other values are `app` and `customer`. */
  accountType?: string;
  active?: boolean;
}

export interface JiraIssueType {
  id?: string;
  name: string;
  subtask?: boolean;
}

export interface JiraAttachment {
  id: string;
  filename: string;
  mimeType?: string;
  size?: number;
}

export interface JiraLinkEntry {
  id: string;
  type: { name: string; inward?: string; outward?: string };
  inwardIssue?: { key: string; fields?: { summary?: string } };
  outwardIssue?: { key: string; fields?: { summary?: string } };
}

export interface JiraIssueFields {
  summary?: string;
  description?: unknown;
  issuetype?: JiraIssueType;
  status?: { id: string; name: string };
  priority?: { id: string; name: string } | null;
  reporter?: JiraUser | null;
  assignee?: JiraUser | null;
  labels?: string[];
  attachment?: JiraAttachment[];
  issuelinks?: JiraLinkEntry[];
  updated?: string;
  created?: string;
  parent?: { key: string };
  /** The sub-tasks of a story. Jira reads them from the issue and not from the search index. */
  subtasks?: { key: string }[];
}

export interface JiraIssue {
  id?: string;
  key: string;
  fields: JiraIssueFields;
}

/** The answer of `POST /rest/api/3/search/jql` (paging with `nextPageToken`). */
export interface SearchAnswer {
  issues: JiraIssue[];
  nextPageToken?: string;
  isLast?: boolean;
}

export interface JiraComment {
  id: string;
  author?: JiraUser;
  body?: unknown;
  created: string;
}

/** The REST path of an issue. */
export function issuePath(key: string): string {
  return `/rest/api/3/issue/${encodeURIComponent(key)}`;
}

/** Makes a `TrackerUser` from a Jira user. */
export function trackerUser(user: JiraUser): TrackerUser {
  return { id: user.accountId, name: user.displayName ?? user.accountId, ...(user.emailAddress === undefined ? {} : { email: user.emailAddress }) };
}

/** Turns a Jira time such as `2026-10-28T10:00:00.000+0100` into a UTC ISO time with `Z` (D-21). */
export function toUtcIso(value: string): string {
  const normal = value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const time = Date.parse(normal);
  return Number.isNaN(time) ? value : new Date(time).toISOString();
}
