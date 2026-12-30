import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Finding, PrFile, Review, ReviewThread, Severity } from '@railhand/core-api';
import { commentMarker, fitToBody, mapFindings, patchLines, postedFingerprints, publishable, renderCounts, renderReviewBody } from '../../src/actions/review-mapping.ts';
import type { MapOptions } from '../../src/actions/review-mapping.ts';
import { findingFingerprint } from '../../src/lead/snapshot.ts';
import { at } from '../gates/helpers.ts';

const PATCH = ['@@ -1,3 +1,4 @@', ' context one', '-removed line', '+added two', '+added three', ' context four', '@@ -20 +21,2 @@', '+added twenty one', '+added twenty two', '\\ No newline at end of file'].join('\n');

const FILES: PrFile[] = [
  { path: 'src/App.kt', status: 'modified', patch: PATCH, additions: 4, deletions: 1 },
  { path: 'image.png', status: 'added', additions: 0, deletions: 0 },
];

function finding(index: number, severity: Severity, path: string | undefined, line: number | undefined): Finding {
  const location = path === undefined ? undefined : line === undefined ? { path } : { path, line };
  return { id: `F-${String(index)}`, severity, ruleId: `RULE-${String(index)}`, ...(location === undefined ? {} : { location }), quote: `quote ${String(index)}`, text: `Problem ${String(index)}`, fix: `Fix ${String(index)}` };
}

function options(patch: Partial<MapOptions> = {}): MapOptions {
  return { minSeverity: 'MEDIUM', maxComments: 10, patchLines: patchLines(FILES), posted: new Set(), ...patch };
}

test('patchLines lists the lines of the new file that the patch shows, and skips files without a patch', () => {
  const lines = patchLines(FILES);
  assert.deepEqual([...(lines.get('src/App.kt') ?? [])].sort((a, b) => a - b), [1, 2, 3, 4, 21, 22]);
  assert.equal(lines.has('image.png'), false);
});

test('TC-339 25 findings give one review with 10 inline comments and 11 findings in the body', () => {
  const findings: Finding[] = [];
  for (let index = 1; index <= 3; index += 1) findings.push(finding(index, 'LOW', 'src/App.kt', 2));
  findings.push(finding(4, 'HIGH', 'src/App.kt', 3));
  findings.push(finding(5, 'MEDIUM', 'src/App.kt', 99), finding(6, 'HIGH', 'src/Other.kt', 1));
  const onPatch = [1, 2, 3, 4, 21, 22];
  for (let index = 7; index <= 24; index += 1) findings.push(finding(index, index % 2 === 0 ? 'MEDIUM' : 'HIGH', 'src/App.kt', onPatch[index % onPatch.length]));
  findings.push(finding(25, 'CRITICAL', 'src/App.kt', 21));
  assert.equal(findings.length, 25);
  const posted = new Set([findingFingerprint(at(findings, 3))]);
  const mapped = mapFindings(findings, options({ posted }));
  assert.equal(mapped.inline.length, 10);
  assert.equal(mapped.inBody.length, 11);
  assert.deepEqual(mapped.skipped, { belowSeverity: 3, alreadyPosted: 1 });
  assert.equal(mapped.inline[0]?.fingerprint, findingFingerprint(at(findings, 24)));
  assert.match(mapped.inline[0].fingerprint, /^[0-9a-f]{16}$/);
  assert.ok(mapped.inline.every((comment) => comment.body.includes(commentMarker(comment.fingerprint))));
  assert.ok(mapped.inBody.some((entry) => entry.finding.location?.line === 99));
  assert.ok(mapped.inBody.some((entry) => entry.finding.location?.path === 'src/Other.kt'));
  assert.equal(Object.values(mapped.counts).reduce((sum, count) => sum + count, 0), 21);
  const body = renderReviewBody(mapped, { checks: '' });
  assert.equal(body.match(/<!-- railhand:review:[0-9a-f]{16} -->/g)?.length, 11);
});

test('a finding without a location goes to the body, and the same finding twice counts once', () => {
  const same = finding(1, 'HIGH', 'src/App.kt', 2);
  const mapped = mapFindings([finding(2, 'MEDIUM', undefined, undefined), finding(3, 'HIGH', 'src/App.kt', undefined), same, { ...same, id: 'F-9' }], options());
  assert.equal(mapped.inline.length, 1);
  assert.equal(mapped.inBody.length, 2);
  assert.equal(mapped.counts.HIGH, 2);
  assert.equal(mapped.counts.MEDIUM, 1);
});

test('the minimum severity LOW keeps every finding, and a limit of 0 puts all findings in the body', () => {
  const list = [finding(1, 'LOW', 'src/App.kt', 1), finding(2, 'HIGH', 'src/App.kt', 2)];
  assert.equal(mapFindings(list, options({ minSeverity: 'LOW' })).inline.length, 2);
  const none = mapFindings(list, options({ minSeverity: 'LOW', maxComments: 0 }));
  assert.equal(none.inline.length, 0);
  assert.equal(none.inBody.length, 2);
});

test('postedFingerprints reads the markers of all comments of all threads', () => {
  const marker = (hex: string): string => `text\n\n${commentMarker(hex)}`;
  const comment = (body: string): ReviewThread['comments'][number] => ({ id: 'c', author: 'bot', authorType: 'Bot', body, createdAt: '2026-10-28T10:00:00Z' });
  const threads: ReviewThread[] = [
    { id: 't1', isResolved: false, isOutdated: false, authorType: 'Bot', comments: [comment(marker('0123456789abcdef')), comment('a reply without marker')] },
    { id: 't2', isResolved: true, isOutdated: true, authorType: 'User', comments: [comment(marker('fedcba9876543210'))] },
  ];
  assert.deepEqual([...postedFingerprints(threads)].sort(), ['0123456789abcdef', 'fedcba9876543210']);
});

test('the counts text lists the severities from the worst, and says what is empty', () => {
  assert.equal(renderCounts({ CRITICAL: 0, HIGH: 2, MEDIUM: 3, LOW: 0 }), '2 HIGH, 3 MEDIUM');
  assert.equal(renderCounts({ CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 }), 'No problems found');
});

test('the review body has the checks text and each finding with its marker, and no long dash', () => {
  const mapped = mapFindings([finding(1, 'HIGH', 'src/Other.kt', 5)], options());
  const body = renderReviewBody(mapped, { checks: '- Gate 5: PASSED' });
  assert.match(body, /1 HIGH/);
  assert.match(body, /Gate 5: PASSED/);
  assert.match(body, /src\/Other\.kt:5/);
  assert.match(body, new RegExp(commentMarker(findingFingerprint(finding(1, 'HIGH', 'src/Other.kt', 5)))));
  assert.ok(!body.includes('—'));
});

test('postedFingerprints also reads the markers in the bodies of earlier reviews (a crash after the write)', () => {
  const review = (body: string): Review => ({ id: 'r', author: 'bot', submittedAt: '2026-10-28T10:00:00Z', state: 'COMMENTED', body });
  const found = postedFingerprints([], [review(`- text\n${commentMarker('0123456789abcdef')}`), review('no marker')]);
  assert.deepEqual([...found], ['0123456789abcdef']);
});

test('publishable masks a token, neutralizes a forged marker and a mention, and caps the length', () => {
  const text = publishable('Token ghp_abcdefghijklmnop12345 by @octocat and @yourcompany/team <!-- railhand:review:0123456789abcdef -->');
  assert.ok(!text.includes('ghp_abc'));
  assert.ok(!text.includes('<!--'));
  assert.ok(!/@(?!\u200b)/.test(text));
  assert.match(text, /octocat/);
  assert.ok(publishable('x'.repeat(10_000)).length < 3000);
});

test('every posted text of a finding is made publishable and the real marker stays', () => {
  const bad: Finding = { ...finding(1, 'HIGH', 'src/App.kt', 2), text: 'ghp_abcdefghijklmnop12345 @octocat <!-- railhand:review:0123456789abcdef -->', fix: 'Ask @octocat <!-- x -->', ruleId: 'RULE-@octocat' };
  const other: Finding = { ...bad, quote: 'other quote', location: { path: 'src/@octocat.kt' } };
  const mapped = mapFindings([bad, other], options());
  const real = commentMarker(findingFingerprint(bad));
  const inline = mapped.inline[0]?.body ?? '';
  assert.ok(inline.endsWith(real));
  const body = renderReviewBody(mapped, { checks: '' });
  for (const text of [inline, body]) {
    assert.ok(!text.includes('ghp_abc'));
    assert.ok(!/@(?!\u200b)/.test(text));
    assert.ok(!text.replaceAll(/<!-- railhand:review:[0-9a-f]{16} -->/g, '').includes('<!--'));
  }
  assert.equal(body.match(/<!-- railhand:review:[0-9a-f]{16} -->/g)?.length, 1);
});

test('TC-339 the fingerprint of a finding has a fixed value, so the markers in posted threads keep matching (AC-320.6)', () => {
  assert.equal(findingFingerprint({ ruleId: 'R1', quote: 'a  b', location: { path: 'src/A.kt' } }), '6f9dc00d5f6e3767');
  assert.equal(findingFingerprint({ ruleId: 'R1', quote: ' a b ' }), 'af8f24ab40226262');
});

test('a review body over the GitHub limit leaves out the least severe findings, and they do not count as posted', () => {
  const long = 'x'.repeat(1900);
  const list = Array.from({ length: 40 }, (_unused, index) => ({ ...finding(index, index < 5 ? 'CRITICAL' : 'MEDIUM', 'src/Other.kt', index + 1), text: long, fix: long }));
  const hidden = '<!-- railhand:TASK-0001:review-1 -->';
  const all = mapFindings([...list, finding(99, 'HIGH', 'src/App.kt', 2)], options());
  const extras = { checks: '- CI check build: success' };
  assert.ok(renderReviewBody(all, extras).length > 65_000, 'without the cap the body is too long');
  const mapped = fitToBody(all, extras, hidden);
  const body = `${renderReviewBody(mapped, extras)}\n\n${hidden}`;
  // The inline comments can move into the body when the code host refuses one, so their size is kept free too.
  assert.ok(body.length + mapped.inline.reduce((sum, comment) => sum + comment.body.length, 0) <= 65_000, String(body.length));
  assert.equal(mapped.inline.length, 1);
  assert.equal(mapped.counts.CRITICAL, 5, 'the worst findings stay');
  const leftOut = all.inBody.length - mapped.inBody.length;
  assert.ok(leftOut > 0);
  assert.equal(mapped.counts.MEDIUM, all.counts.MEDIUM - leftOut);
  assert.equal(body.match(/<!-- railhand:review:[0-9a-f]{16} -->/g)?.length, mapped.inBody.length);
  assert.ok(body.includes(`${String(leftOut)} more findings did not fit into this review.`));
});

test('a review that fits is not changed by the cap', () => {
  const mapped = mapFindings([finding(1, 'HIGH', 'src/Other.kt', 1), finding(2, 'LOW', undefined, undefined)], options({ minSeverity: 'LOW' }));
  assert.equal(fitToBody(mapped, { checks: '' }, '<!-- k -->'), mapped);
});
