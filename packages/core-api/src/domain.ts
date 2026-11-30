import { z } from 'zod';

/** Kinds of a story. A `review` story reviews a pull request of another developer. A `pr-fix` story answers the review comments of a pull request. */
export const STORY_KINDS = ['feature', 'bug', 'review', 'pr-fix'] as const;
export type StoryKind = (typeof STORY_KINDS)[number];
export const StoryKindSchema = z.enum(STORY_KINDS);

/** States of a story. Tracker modules map them to their own statuses. */
export const STORY_STATES = [
  'ANALYZING',
  'NEEDS_REFINEMENT',
  'SPEC_DRAFTING',
  'SPEC_REVIEW',
  'PLANNING',
  'IMPLEMENTING',
  'HUMAN_REVIEW',
  'REVIEWING',
  'REVIEWED',
  'BLOCKED',
  'CANCELLED',
  'DONE',
] as const;
export type StoryState = (typeof STORY_STATES)[number];
export const StoryStateSchema = z.enum(STORY_STATES);

/** States of one part (one sub-task, one branch, one pull request). */
export const PART_STATES = [
  'PLANNING',
  'PLAN_REVIEW',
  'PLANNED',
  'CODING',
  'GATES',
  'AI_REVIEW',
  'FIXING',
  'PR_REVIEW',
  'REBASING',
  'HUMAN_REVIEW',
  'DONE',
  'BLOCKED',
  'CANCELLED',
] as const;
export type PartState = (typeof PART_STATES)[number];
export const PartStateSchema = z.enum(PART_STATES);

/** Severity of a finding, highest first. */
export const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SeveritySchema = z.enum(SEVERITIES);

/** Quality gates 0 to 6. */
export const GATE_IDS = [0, 1, 2, 3, 4, 5, 6] as const;
export type GateId = (typeof GATE_IDS)[number];
export const GateIdSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6)]);

/** Result of one gate. */
export const GATE_STATUSES = ['PASSED', 'FAILED', 'NOT_VERIFIED', 'ERROR'] as const;
export type GateStatus = (typeof GATE_STATUSES)[number];
export const GateStatusSchema = z.enum(GATE_STATUSES);

/** Kinds of an error. They decide what the Team Lead does (FR-702). */
export const ERROR_KINDS = ['transient', 'permanent', 'agent', 'unknown'] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];
export const ErrorKindSchema = z.enum(ERROR_KINDS);

/** Run modes of the orchestrator. */
export const RUN_MODES = ['local', 'github-actions', 'service'] as const;
export type RunMode = (typeof RUN_MODES)[number];
export const RunModeSchema = z.enum(RUN_MODES);

/** A repository on a code host. Printed as `host:owner/name`. */
export interface RepoRef {
  hostId: string;
  owner: string;
  name: string;
}

/** A user of the tracker (a Jira account or a name from a Markdown story file). */
export interface TrackerUser {
  id: string;
  name: string;
  email?: string;
}

/** Makes the compiler report a missing case in an exhaustive `switch`. */
export function assertNever(x: never): never {
  throw new Error(`Unexpected value: ${String(x)}`);
}

/** Prints a repository as `host:owner/name`. */
export function formatRepoRef(ref: RepoRef): string {
  return `${ref.hostId}:${ref.owner}/${ref.name}`;
}

const REPO_REF = /^([^:/\s]+):([^:/\s]+)\/([^:/\s]+)$/;

/** Reads `host:owner/name`. Returns `undefined` for any other text. */
export function parseRepoRef(text: string): RepoRef | undefined {
  const match = REPO_REF.exec(text);
  if (match === null) return undefined;
  const [, hostId, owner, name] = match;
  if (hostId === undefined || owner === undefined || name === undefined) return undefined;
  // The owner and the name become folder names (AC-803.5), so a dot segment is not allowed.
  if (owner === '.' || owner === '..' || name === '.' || name === '..') return undefined;
  return { hostId, owner, name };
}
