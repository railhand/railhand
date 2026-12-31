import { z } from 'zod';
import type { ParsedDoc } from './front-matter.ts';

/** The priority words of a story file and their numbers (AC-1110.1). */
export const PRIORITY_NUMBERS = { highest: 1, high: 2, medium: 3, low: 4, lowest: 5 } as const;
export type PriorityWord = keyof typeof PRIORITY_NUMBERS;

const Empty = z.preprocess((value) => (value === null || value === '' ? undefined : value), z.string().optional());

const StoryFrontMatterSchema = z.looseObject({
  status: z.enum(['draft', 'ready'], { error: 'status must be draft or ready' }),
  type: z.preprocess((value) => value ?? 'feature', z.enum(['feature', 'bug', 'review', 'pr-fix'], { error: 'type must be feature, bug, review or pr-fix' })),
  title: z.string({ error: 'title is required' }).trim().min(1, 'title is required'),
  repository: Empty,
  owner: Empty,
  priority: z.preprocess(
    (value) => value ?? 'medium',
    z.enum(['highest', 'high', 'medium', 'low', 'lowest'], { error: 'priority must be highest, high, medium, low or lowest' }),
  ),
  pullRequest: Empty,
  request: z.preprocess(
    (value) => (value === null || value === '' ? undefined : value),
    z.enum(['resume', 'cancel', 'refine'], { error: 'request must be resume, cancel or refine' }).optional(),
  ),
  key: Empty,
});

/** A story file that passed the checks of spec section 3.1. */
export interface StoryFile {
  status: 'draft' | 'ready';
  type: 'feature' | 'bug' | 'review' | 'pr-fix';
  title: string;
  repository?: string;
  owner?: string;
  priority: PriorityWord;
  pullRequest?: string;
  request?: 'resume' | 'cancel' | 'refine';
  key?: string;
  body: string;
}

/** The result of a check: the file, or a reason in plain words. */
export type StoryCheck = { ok: true; story: StoryFile } | { ok: false; reason: string };

function describeIssues(error: z.ZodError): string {
  return error.issues.map((issue) => (issue.path.length > 0 ? `${issue.path.map(String).join('.')}: ${issue.message}` : issue.message)).join(', ');
}

const PULL_REQUEST_URL = /https?:\/\/[^\s<>()[\]]+\/pull\/\d+/;

/** The pull request of a story: the front matter, and for a `pr-fix` story also the first pull request URL of the text (AC-1102.5). */
function pullRequestOf(type: StoryFile['type'], pullRequest: string | undefined, body: string): string | undefined {
  return pullRequest ?? (type === 'pr-fix' ? PULL_REQUEST_URL.exec(body)?.[0] : undefined);
}

/** A draft is not ready, so an inbox file with `status: draft` is ignored whatever else it holds (AC-1102.2). */
export function isDraft(doc: ParsedDoc): boolean {
  return doc.data.status === 'draft';
}

/** Checks the front matter of a story file. A `review` story and a `pr-fix` story need a pull request. */
export function checkStoryFile(doc: ParsedDoc): StoryCheck {
  if (!doc.hasFrontMatter) return { ok: false, reason: 'The file has no front matter. Start the file with a block between two "---" lines.' };
  const parsed = StoryFrontMatterSchema.safeParse(doc.data);
  if (!parsed.success) return { ok: false, reason: describeIssues(parsed.error) };
  const data = parsed.data;
  const pullRequest = pullRequestOf(data.type, data.pullRequest, doc.body);
  if ((data.type === 'review' || data.type === 'pr-fix') && pullRequest === undefined) {
    return { ok: false, reason: `pullRequest: a story of type ${data.type} needs the URL of the pull request` };
  }
  const story: StoryFile = { status: data.status, type: data.type, title: data.title, priority: data.priority, body: doc.body };
  if (data.repository !== undefined) story.repository = data.repository;
  if (data.owner !== undefined) story.owner = data.owner;
  if (pullRequest !== undefined) story.pullRequest = pullRequest;
  if (data.request !== undefined) story.request = data.request;
  if (data.key !== undefined) story.key = data.key;
  return { ok: true, story };
}

const ROUND_STATUS = z.enum(['open', 'answered']);
const DECISIONS = z.enum(['pending', 'approved', 'changes-requested']);

/** Checks the `status` of a question round file. Returns a reason or undefined. */
export function checkRoundFile(doc: ParsedDoc): string | undefined {
  const parsed = ROUND_STATUS.safeParse(doc.data.status);
  return parsed.success ? undefined : 'status must be open or answered';
}

/** Reads the `decision` of a spec review file. Returns the decision or a reason. */
export function checkReviewFile(doc: ParsedDoc): { decision: z.infer<typeof DECISIONS> } | { reason: string } {
  const parsed = DECISIONS.safeParse(doc.data.decision);
  return parsed.success ? { decision: parsed.data } : { reason: 'decision must be pending, approved or changes-requested' };
}
