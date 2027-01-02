import { OrchError, parseRepoRef } from '@railhand/core-api';
import type { CreateReviewAction, ReviewGatesAction } from '../workflow/review-actions.ts';
import { releaseCheckoutOf } from './checkout-folder.ts';
import { externalWrite } from './context.ts';
import type { ExecContext } from './context.ts';
import { saveGateOutcome, saveOutcome } from './outcomes.ts';
import { publicText } from './public-text.ts';
import { fitToBody, mapFindings, patchLines, postedFingerprints, renderReviewBody } from './review-mapping.ts';
import { diffIsCut } from './review-units.ts';
import { reviewCheckoutKey } from './review-checkout.ts';
import { addPosted, readCheckResults, readFacts, readPendingReview, readPosted, renderChecks, writeCheckResults, writePendingReview } from './review-files.ts';
import type { ReviewFacts } from './review-files.ts';

async function needFacts(ctx: ExecContext, storyKey: string): Promise<ReviewFacts> {
  const facts = await readFacts(ctx.paths.storyDir(storyKey));
  if (facts === undefined) throw new OrchError('permanent', `Review request ${storyKey} has no saved pull request facts`, { system: 'engine' });
  return facts;
}

/**
 * Runs the diff only checks of Gate 5 and plans the review runs (AC-320.3, FR-607). No build command and no test runs (AC-320.4).
 * A gate with the status `ERROR` is a tool failure for the Team Lead. The outcome keeps the reports and the plan.
 */
export async function reviewGates(ctx: ExecContext, action: ReviewGatesAction): Promise<void> {
  const storyDir = ctx.paths.storyDir(action.storyKey);
  const facts = await needFacts(ctx, action.storyKey);
  const { gates } = ctx.services;
  if (gates.runPullRequest === undefined) throw new OrchError('permanent', 'The gate service cannot check a pull request', { system: 'engine' });
  const result = await gates.runPullRequest({ storyKey: action.storyKey, round: action.round, checkout: facts.checkout, baseDir: storyDir, baseRef: `origin/${facts.baseBranch}`, repository: facts.repository });
  await writeCheckResults(storyDir, renderChecks(result.reports, facts.checks));
  const id = `${action.storyKey}:review-gates:${String(action.round)}`;
  const { state } = await ctx.load(action.storyKey);
  await saveGateOutcome(ctx, { id, promptId: 'review-gates', round: action.round, step: 'review-gates', ok: true, results: result.reports, planned: result.planned }, result.reports, { storyKey: action.storyKey, state });
  await ctx.runLog(action.storyKey).append({ kind: 'review-gates', storyKey: action.storyKey, statuses: result.reports.map((report) => report.status), planned: result.planned.map((entry) => entry.id) });
}

/**
 * Posts one review with the event `COMMENT` (AC-320.5). The threads and the earlier reviews are read again, so a finding that is already on the pull request is skipped.
 * With no finding left nothing is posted, except when the diff was cut: then the review says so. The body ends with the hidden key of the write,
 * so a repeat after a crash finds it and does not post again (workflow section 4.2). The fingerprints are saved, so a second review posts only new findings (AC-320.7).
 */
export async function createReview(ctx: ExecContext, action: CreateReviewAction): Promise<void> {
  const storyDir = ctx.paths.storyDir(action.storyKey);
  const record = await ctx.load(action.storyKey);
  const facts = await needFacts(ctx, action.storyKey);
  const found = record.pullRequestUrl === undefined ? undefined : ctx.ports.codeHostOfUrl?.(record.pullRequestUrl);
  const repo = parseRepoRef(facts.repository);
  if (found === undefined || repo === undefined) throw new OrchError('permanent', `No code host for the pull request of ${action.storyKey}`, { system: 'code-host' });
  const reviews = await found.host.listReviews(repo, facts.number);
  const posted = new Set([...(await readPosted(storyDir)), ...postedFingerprints(await found.host.listReviewThreads(repo, facts.number), reviews)]);
  const hide = (text: string): string => publicText(ctx, text);
  const all = mapFindings(action.findings, { minSeverity: action.minSeverity, maxComments: action.maxComments, patchLines: patchLines(facts.files), posted, mask: hide });
  const diffCut = await diffIsCut(facts.checkout, facts.baseBranch);
  const hidden = `<!-- ${action.idempotencyKey} -->`;
  const extras = { mask: hide, checks: hide(await readCheckResults(storyDir)), noIssue: facts.issueKeys.length === 0, diffCut };
  // Findings that do not fit into the body are left out here, so they are not saved as posted.
  const mapped = fitToBody(all, extras, hidden);
  const earlier = reviews.find((review) => review.body.includes(hidden));
  // After a kill or a lost answer the review is on the pull request, and its findings count as posted. So the numbers of the
  // first run are used.
  const saved = earlier === undefined ? undefined : await readPendingReview(storyDir, action.idempotencyKey);
  const pending = saved ?? { key: action.idempotencyKey, counts: mapped.counts, skippedPosted: mapped.skipped.alreadyPosted, fingerprints: [...mapped.inline, ...mapped.inBody].map((entry) => entry.fingerprint) };
  let url = earlier === undefined ? undefined : (earlier.url ?? facts.url);
  if (pending.fingerprints.length > 0 || diffCut || mapped.leftOut !== undefined) {
    if (earlier === undefined) {
      await writePendingReview(storyDir, pending);
      const body = renderReviewBody(mapped, extras);
      const input = { body: `${body}\n\n${hidden}`, comments: mapped.inline.map(({ path, line, body: text }) => ({ path, line, body: text })), commitSha: facts.headSha };
      const event = { storyKey: action.storyKey, user: record.owner, tool: 'code-host', target: String(facts.number), action: 'create-review', idempotencyKey: action.idempotencyKey };
      url = (await externalWrite(ctx, event, () => found.host.createReview(repo, facts.number, input))).url;
    }
    await addPosted(storyDir, pending.fingerprints);
  }
  const id = `${action.storyKey}:review-posted:${String(action.round)}`;
  await saveOutcome(storyDir, { id, step: 'review-posted', ok: true, promptId: 'review-posted', round: action.round, ...(url === undefined ? {} : { url }), counts: pending.counts, skippedPosted: pending.skippedPosted, ...(diffCut ? { diffCut } : {}) }, ctx.clock.now());
  await releaseCheckoutOf(ctx, reviewCheckoutKey(action.storyKey));
  await ctx.runLog(action.storyKey).append({ kind: 'review-posted', storyKey: action.storyKey, inline: mapped.inline.length, body: mapped.inBody.length, skipped: mapped.skipped });
}
