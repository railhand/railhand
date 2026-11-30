import { SEVERITIES } from '@railhand/core-api';
import type { Finding, PrFile, Review, ReviewThread, Severity } from '@railhand/core-api';
import { findingFingerprint } from '../lead/snapshot.ts';
import { mask } from '../log/mask.ts';
import { DIFF_CUT_NOTE } from '../workflow/review-steps.ts';
import { renderCounts } from '../workflow/step-helpers.ts';

export { renderCounts };

/** One inline comment of the review, with the fingerprint of its finding. */
export interface InlineComment {
  path: string;
  line: number;
  body: string;
  fingerprint: string;
}

/** A finding that goes to the review body. */
export interface BodyFinding {
  finding: Finding;
  fingerprint: string;
}

/** What `mapFindings` decided (AC-320.5). */
export interface MappedReview {
  /** The inline comments, worst severity first. At most `maxComments`. */
  inline: InlineComment[];
  /** The findings outside the patch, and those over the limit. Worst severity first. */
  inBody: BodyFinding[];
  skipped: { belowSeverity: number; alreadyPosted: number };
  /** The number of published findings for each severity (inline and in the body). */
  counts: Record<Severity, number>;
}

/** The settings of `mapFindings`. */
export interface MapOptions {
  /** Findings below this severity are not published (`review.minSeverity`). */
  minSeverity: Severity;
  /** The largest number of inline comments (`review.maxComments`). */
  maxComments: number;
  /** The lines of the new file that the patch shows, by path. */
  patchLines: ReadonlyMap<string, ReadonlySet<number>>;
  /** The fingerprints that a thread has already (AC-320.5). */
  posted: ReadonlySet<string>;
}

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const MARKER = /<!-- railhand:review:([0-9a-f]{16}) -->/g;

/** The hidden marker of a finding in a comment (AC-320.5). */
export function commentMarker(fingerprint: string): string {
  return `<!-- railhand:review:${fingerprint} -->`;
}

/**
 * The lines of the new file that the patches show: added lines and context lines. A comment on such a line is accepted by the code host.
 * A file without a patch (binary or very large) has no line.
 */
export function patchLines(files: readonly PrFile[]): Map<string, Set<number>> {
  const result = new Map<string, Set<number>>();
  for (const file of files) {
    if (file.patch === undefined) continue;
    const lines = new Set<number>();
    let next = 0;
    for (const text of file.patch.split('\n')) {
      const hunk = HUNK.exec(text);
      if (hunk !== null) {
        next = Number(hunk[1]);
      } else if (text.startsWith('+') || text.startsWith(' ')) {
        lines.add(next);
        next += 1;
      }
    }
    result.set(file.path, lines);
  }
  return result;
}

/** The fingerprints of earlier findings that the comments of the threads and the bodies of earlier reviews carry. */
export function postedFingerprints(threads: readonly ReviewThread[], reviews: readonly Review[] = []): Set<string> {
  const found = new Set<string>();
  const bodies = [...threads.flatMap((thread) => thread.comments.map((comment) => comment.body)), ...reviews.map((review) => review.body)];
  for (const body of bodies) {
    for (const match of body.matchAll(MARKER)) if (match[1] !== undefined) found.add(match[1]);
  }
  return found;
}

const MAX_TEXT_CHARS = 2000;

/**
 * Makes a text of a model safe for a public pull request: secrets are masked, a comment start (a forged marker) and a mention are broken,
 * and the length is capped. The text of a finding comes from a model that read the text of a stranger.
 */
export function publishable(text: string): string {
  const safe = mask(text, []).replaceAll('<!--', '&lt;!--').replaceAll('@', '@\u200b');
  return safe.length <= MAX_TEXT_CHARS ? safe : `${safe.slice(0, MAX_TEXT_CHARS)}...`;
}

function rank(severity: Severity): number {
  return SEVERITIES.indexOf(severity);
}

function emptyCounts(): Record<Severity, number> {
  return { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
}

/** The text of one finding for an inline comment or for the body. */
function findingText(finding: Finding, fingerprint: string): string {
  const fix = finding.fix.trim() === '' ? '' : `\n\nFix: ${publishable(finding.fix.trim())}`;
  return `**${finding.severity}** (${publishable(finding.ruleId)})\n\n${publishable(finding.text.trim())}${fix}\n\n${commentMarker(fingerprint)}`;
}

function onPatch(finding: Finding, lines: MapOptions['patchLines']): finding is Finding & { location: { path: string; line: number } } {
  const location = finding.location;
  return location?.line !== undefined && lines.get(location.path)?.has(location.line) === true;
}

/**
 * Chooses what to publish (AC-320.5). Findings below `minSeverity` and findings that a thread already has are skipped.
 * A finding on a line of the patch is an inline comment, worst severity first, at most `maxComments`.
 * All other findings, and those over the limit, go to the body. The same fingerprint counts once.
 */
export function mapFindings(findings: readonly Finding[], options: MapOptions): MappedReview {
  const result: MappedReview = { inline: [], inBody: [], skipped: { belowSeverity: 0, alreadyPosted: 0 }, counts: emptyCounts() };
  const seen = new Set<string>();
  const kept: { finding: Finding; fingerprint: string }[] = [];
  for (const finding of findings) {
    const fingerprint = findingFingerprint(finding);
    if (rank(finding.severity) > rank(options.minSeverity)) result.skipped.belowSeverity += 1;
    else if (options.posted.has(fingerprint)) result.skipped.alreadyPosted += 1;
    else if (!seen.has(fingerprint)) {
      seen.add(fingerprint);
      kept.push({ finding, fingerprint });
    }
  }
  kept.sort((a, b) => rank(a.finding.severity) - rank(b.finding.severity));
  for (const entry of kept) {
    const { finding, fingerprint } = entry;
    result.counts[finding.severity] += 1;
    if (result.inline.length < options.maxComments && onPatch(finding, options.patchLines)) {
      result.inline.push({ path: finding.location.path, line: finding.location.line, body: findingText(finding, fingerprint), fingerprint });
    } else {
      result.inBody.push(entry);
    }
  }
  return result;
}

const NO_ISSUE_BODY = 'No linked issue was found. This review used the text of the pull request and of the review request.';

/** The extra text of the review body. */
export interface BodyExtras {
  /** The results of the diff checks and of the CI checks, as Markdown lines. */
  checks: string;
  /** True when no issue could be read for the pull request. The body says so (AC-320.2). */
  noIssue?: boolean;
  /** True when the diff was cut before the review runs. The body says so. */
  diffCut?: boolean;
}

function placeOf(finding: Finding): string {
  const location = finding.location;
  if (location === undefined) return 'no location';
  return publishable(location.line === undefined ? location.path : `${location.path}:${String(location.line)}`);
}

/** The body of the review: the counts, the findings that are not inline, and the check results. */
export function renderReviewBody(mapped: MappedReview, extras: BodyExtras): string {
  const lines = [`AI review of this pull request: ${renderCounts(mapped.counts)}.`];
  if (mapped.inline.length > 0) lines.push('', `${String(mapped.inline.length)} findings are inline comments on the changed lines.`);
  if (mapped.inBody.length > 0) {
    lines.push('', '### Other findings', '');
    for (const entry of mapped.inBody) lines.push(`- ${findingText(entry.finding, entry.fingerprint).replaceAll('\n\n', ' ').replaceAll('\n', ' ')} (${placeOf(entry.finding)})`);
  }
  if (extras.noIssue === true) lines.push('', NO_ISSUE_BODY);
  if (extras.diffCut === true) lines.push('', DIFF_CUT_NOTE);
  if (extras.checks.trim() !== '') lines.push('', '### Checks', '', extras.checks.trim());
  return lines.join('\n');
}
