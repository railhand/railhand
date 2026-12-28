import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Finding } from '@railhand/core-api';
import { composePrBody } from '../../src/actions/pr-body.ts';
import { toReport } from '../../src/engine/gate-adapter.ts';
import type { GateResult } from '../../src/gates/types.ts';

function finding(id: string, ruleId: string, severity: Finding['severity']): Finding {
  return { id, severity, ruleId, location: { path: 'src/A.kt', line: 3 }, quote: 'q', text: `Problem ${id}`, fix: 'f' };
}

const GATE6: GateResult = {
  gate: 6, name: 'AI code review', status: 'FAILED', command: '', durationMs: 2500, excerpt: '', reason: 'findings', checks: [],
  reviews: [
    { id: 'review-code-spec', origin: 'core', findings: [finding('1', 'REQ-001', 'MEDIUM')], dropped: 0, costUsd: 0 },
    { id: 'review-code-standards', origin: 'core', findings: [finding('2', 'STD-012', 'LOW')], dropped: 0, costUsd: 0 },
  ],
};
const GATE3: GateResult = { gate: 3, name: 'Build and tests', status: 'NOT_VERIFIED', command: 'mvn -q compile', durationMs: 800, excerpt: '', reason: 'build only', checks: [{ id: 'build', status: 'NOT_VERIFIED', reason: 'no test command' }] };

test('AC-412.1 the pull request report has the duration, separate spec and standards lists and the NOT_VERIFIED warning', () => {
  const body = composePrBody({ autonomy: 'full', reports: [toReport(GATE3), toReport(GATE6)], warnings: ['A library file is old'], openComments: [], description: 'Text.', links: [] });
  assert.match(body, /\| Gate \| Status \| Command \| Duration \| Reason \|/);
  assert.match(body, /\| 3 Build and tests \| NOT_VERIFIED \| `mvn -q compile` \| 800 ms \|/);
  assert.match(body, /\| 6 AI code review \| FAILED \| - \| 2\.5 s \|/);
  assert.match(body, /## Spec findings\n\n- \[MEDIUM\] REQ-001 \(src\/A\.kt:3\): Problem 1\n/);
  assert.match(body, /## Standards findings\n\n- \[LOW\] STD-012 \(src\/A\.kt:3\): Problem 2\n/);
  assert.match(body, /Gate 3 build/);
  assert.match(body, /NOT_VERIFIED/);
  assert.match(body, /- A library file is old/);
});

test('build-only and unverified autonomy are still listed in the pull request report', () => {
  const build = composePrBody({ autonomy: 'build-only', reports: [], warnings: [], openComments: [], description: 'T', links: [] });
  assert.match(build, /- tests: not run \(build-only\)/);
  const unverified = composePrBody({ autonomy: 'unverified', reports: [], warnings: [], openComments: [], description: 'T', links: [] });
  assert.match(unverified, /autonomy is unverified/);
});

test('TC-430 the report has one line with the tokens of the story when they are known, and no line otherwise', () => {
  const input = { autonomy: 'full' as const, reports: [toReport(GATE3)], warnings: [], openComments: [], description: 'Text.', links: [] };
  const known = composePrBody({ ...input, usage: { inputTokens: 12345, outputTokens: 678, cacheReadTokens: 0 } });
  assert.equal(known.split('\n').filter((line) => line.includes('tokens')).length, 1);
  assert.match(known, /\nAgent tokens of the story: 12,345 input, 678 output\.\n/);
  assert.doesNotMatch(known, /[$€]|USD/);
  assert.doesNotMatch(composePrBody(input), /tokens/);
});

test('TC-431 the report has one line with the agent run counts of the story when runStats is given, and none otherwise', () => {
  const input = { autonomy: 'full' as const, reports: [toReport(GATE3)], warnings: [], openComments: [], description: 'Text.', links: [] };
  const known = composePrBody({ ...input, runStats: { total: 12, repairs: 2, failed: 3 } });
  assert.match(known, /\nAgent runs of the story: 12 runs, 2 repairs, 3 failed\.\n/);
  assert.doesNotMatch(composePrBody(input), /Agent runs of the story/);
});

test('TC-362 composePrBody prints fallback labels for local paths and keeps https URLs', () => {
  const localLinks = [
    { label: 'Sub-task', url: 'C:\\Users\\yourcompany\\story.md', fallback: 'TASK-0001-01' },
    { label: 'Story', url: '/home/yourcompany/story.md', fallback: 'TASK-0001' },
    { label: 'Spec part', url: '/Users/yourcompany/spec/01-api.md', fallback: 'TASK-0001, part 1' },
    { label: 'Blocking part 02', url: 'file:///C:/Users/yourcompany/pr.md', fallback: 'TASK-0001, part 2' },
  ];
  const input = { autonomy: 'full' as const, reports: [], warnings: [], openComments: [], description: 'Text.' };
  const body = composePrBody({ ...input, links: localLinks });
  for (const line of ['- Sub-task: TASK-0001-01', '- Story: TASK-0001', '- Spec part: TASK-0001, part 1', '- Blocking part 02: TASK-0001, part 2']) assert.ok(body.split('\n').includes(line), line);
  assert.doesNotMatch(body, /yourcompany|Users|home|file:\/\/\/|01-api\.md/);
  const url = 'https://github.yourcompany.example/yourcompany/sample/pull/1';
  const real = composePrBody({ ...input, links: localLinks.map((link) => ({ ...link, url })) }).split('\n');
  for (const link of localLinks) assert.ok(real.includes(`- ${link.label}: ${url}`), link.label);
});
