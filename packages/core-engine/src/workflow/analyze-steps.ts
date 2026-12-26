import { RequirementsReviewSchema } from '@railhand/core-api';
import type { Question, RequirementsReview, StoryKind } from '@railhand/core-api';
import type { Action, RecordPatch } from './actions.ts';
import { reviewAnalyzedMarker } from './ids.ts';
import { knowledgeStep } from './knowledge-step.ts';
import { isPrFix } from './part-helpers.ts';
import { decidePrFixStart } from './pr-fix-steps.ts';
import { REPOSITORY_QUESTION_ID } from './repository-answer.ts';
import { askRound, block, lastOutcome, pendingIds, setState } from './step-helpers.ts';
import type { StepContext } from './step-helpers.ts';
import type { Outcome, UnitDone } from './types.ts';

const ANALYZE = 'analyze-requirements';

const REPOSITORY_QUESTION: Question = {
  id: REPOSITORY_QUESTION_ID,
  title: 'No target repository was found. Which repository should be changed?',
  context: 'The story names no repository, and the analysis could not find one. Write a repository URL, host:owner/name, a key of repositories.catalog or owner/name when one catalog entry has it.',
  options: [],
  recommended: '',
};

const REVIEW_URL_QUESTION: Question = {
  id: 'Q-PULL-REQUEST',
  title: 'Which pull request should be reviewed?',
  context: 'The result says this is a review request, but the story text has no valid pull request URL.',
  options: [],
  recommended: '',
};

function isAnalysis(outcome: Outcome | undefined): outcome is UnitDone {
  return outcome?.step === 'unit' && outcome.ok && outcome.promptId === ANALYZE;
}

/** The questions that come from the failed checks of Gate 0 (AC-303.4). Only checks with a note give a question. */
function questionsFromChecks(review: RequirementsReview): Question[] {
  return review.dorChecks
    .filter((check) => !check.passed && check.note.trim() !== '')
    .map((check) => ({ id: `Q-${check.id}`, title: check.note, context: `Definition of Ready check "${check.id}" failed.`, options: [], recommended: '' }));
}

/**
 * The pull request URL of a story that the story itself declares as a review request (D-30): `type: review` of the story file or
 * `railhand review <url>` set `kind: review` and `pullRequestUrl` in the record. The result of the model never changes it.
 */
function declaredReviewUrl(ctx: StepContext): string | undefined {
  const { kind, pullRequestUrl } = ctx.record;
  return kind === 'review' && pullRequestUrl !== undefined && ctx.cfg.acceptsPullRequestUrl(pullRequestUrl) ? pullRequestUrl : undefined;
}

/** A review request needs a pull request URL that is in the story text and that a code host accepts (AC-303.2). A declared review request has its URL in the record. */
function reviewRequest(ctx: StepContext, review: RequirementsReview, handle: string[]): Action[] {
  const declared = declaredReviewUrl(ctx);
  if (declared !== undefined) return [setState(ctx, 'REVIEWING', 'review request', { handle })];
  const url = review.pullRequestUrl;
  const inText = url !== undefined && (ctx.obs.issue?.text ?? '').includes(url);
  if (url === undefined || !inText || !ctx.cfg.acceptsPullRequestUrl(url)) return askRound(ctx, { kind: 'questions', questions: [REVIEW_URL_QUESTION], handle });
  // The model classified the story, so this analysis is the one of the review request: its result is saved for the review runs.
  const analyzed = reviewAnalyzedMarker(ctx.record.key);
  return [{ kind: 'write-requirements', storyKey: ctx.record.key, review }, setState(ctx, 'REVIEWING', 'review request', { handle: [...handle, analyzed], patch: { kind: 'review', pullRequestUrl: url } })];
}

/** The kind of the story: an issue type of `gates.spec.bugIssueTypes` makes it a bug fix (AC-319.1), else the kind of the analysis. */
export function storyKindOf(ctx: StepContext, review: RequirementsReview): StoryKind {
  const type = (ctx.obs.issue?.type ?? '').toLowerCase();
  return ctx.cfg.gates.spec.bugIssueTypes.some((entry) => entry.toLowerCase() === type) ? 'bug' : review.kind === 'bug' ? 'bug' : ctx.record.kind;
}

function gatePassed(ctx: StepContext, review: RequirementsReview, handle: string[]): Action[] {
  const { record } = ctx;
  const candidate = record.repository ?? review.targetRepository;
  const repository = candidate === undefined ? undefined : ctx.cfg.resolveRepository(candidate);
  if (repository === undefined) return askRound(ctx, { kind: 'questions', questions: [REPOSITORY_QUESTION], handle });
  const kind = storyKindOf(ctx, review);
  const changes: RecordPatch = { ...(record.repository === repository ? {} : { repository }), ...(kind === record.kind ? {} : { kind }) };
  const patch = Object.keys(changes).length === 0 ? undefined : changes;
  const analysed = review.targetRepository === repository ? review : { ...review, targetRepository: repository };
  return [
    { kind: 'write-requirements', storyKey: record.key, review: analysed },
    setState(ctx, 'SPEC_DRAFTING', 'requirements are clear, Gate 0 passed', { handle, ...(patch === undefined ? {} : { patch }) }),
  ];
}

/** The rules for the result of `analyze-requirements`: review request, questions, Gate 0 (FR-303). */
function afterAnalysis(ctx: StepContext, outcome: UnitDone): Action[] {
  const parsed = RequirementsReviewSchema.safeParse(outcome.result);
  const handle = pendingIds(ctx.obs);
  if (!parsed.success) return [{ kind: 'log', storyKey: ctx.record.key, event: 'invalid-result', details: { unit: outcome.id, issues: parsed.error.issues.length } }];
  const review = parsed.data;
  // The kind of the record decides for a story that is declared as a review request. Questions and the kind of the model do not count (D-30).
  if (review.kind === 'review' || ctx.record.kind === 'review') return reviewRequest(ctx, review, handle);
  if (review.questions.length > 0) return askRound(ctx, { kind: 'questions', questions: review.questions, handle });
  const failed = review.dorChecks.some((check) => !check.passed);
  if (!failed) return gatePassed(ctx, review, handle);
  const fromNotes = questionsFromChecks(review);
  if (fromNotes.length > 0) return askRound(ctx, { kind: 'questions', questions: fromNotes, handle });
  return block(ctx, 'Gate 0 failed and no failed check has a note, so there is no question to ask.');
}

/** The rule of the state `ANALYZING` (FR-303). */
export function decideAnalyzing(ctx: StepContext): Action[] {
  if (isPrFix(ctx)) return decidePrFixStart(ctx);
  // A declared review request does not wait for the analysis here: the review flow reads the pull request, loads the knowledge and analyzes (AC-320.3).
  if (declaredReviewUrl(ctx) !== undefined) return [setState(ctx, 'REVIEWING', 'review request', { handle: pendingIds(ctx.obs) })];
  const knowledge = knowledgeStep(ctx, false);
  if (!knowledge.ready) return knowledge.actions;
  const last = lastOutcome(ctx.obs);
  if (isAnalysis(last)) return afterAnalysis(ctx, last);
  if (last !== undefined && !last.ok) return [];
  const round = (ctx.obs.rounds[ANALYZE] ?? 0) + 1;
  return [...knowledge.actions, { kind: 'run-unit', storyKey: ctx.record.key, promptId: ANALYZE, round }];
}
