import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CoverageModel } from '@railhand/core-api';
import { analyzeCrap, crap } from '../../src/gates/crap.ts';
import { newCodeCoverage } from '../../src/gates/coverage.ts';
import { excerpt } from '../../src/gates/excerpt.ts';
import { toReport } from '../../src/engine/gate-adapter.ts';
import { fileDiff } from './helpers.ts';
import type { GateResult } from '../../src/gates/types.ts';

const MODEL: CoverageModel = {
  files: [
    {
      path: 'com/example/Foo.kt',
      coveredLines: [1, 2, 3, 4, 5, 6, 7, 8],
      missedLines: [9, 10],
      methods: [
        { name: 'a', firstLine: 1, lastLine: 5, lineCoverage: 1, complexity: 2 },
        { name: 'b', firstLine: 6, lastLine: 10, lineCoverage: 0.5, complexity: 4 },
      ],
    },
    { path: 'Foo.kt', coveredLines: [1], missedLines: [], methods: [] },
  ],
};

test('TC-411 10 coverable added lines with 8 covered give 80 percent', () => {
  const value = newCodeCoverage(MODEL, [fileDiff('src/main/kotlin/com/example/Foo.kt', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])]);
  assert.equal(value, 80);
});

test('TC-411 a file maps to the longest path suffix and uncoverable lines are ignored', () => {
  assert.equal(newCodeCoverage(MODEL, [fileDiff('other/Foo.kt', [1])]), 100);
  assert.equal(newCodeCoverage(MODEL, [fileDiff('docs/readme.md', [1, 2])]), undefined);
  assert.equal(newCodeCoverage(MODEL, [fileDiff('x/com/example/Foo.kt', [11])]), undefined);
  assert.equal(newCodeCoverage({ files: [] }, []), undefined);
});

test('TC-413 CRAP of complexity 4 and coverage 0.5 is 6', () => {
  assert.equal(crap(4, 0.5), 6);
  assert.equal(crap(3, 1), 3);
  assert.equal(crap(10, 0), 110);
});

test('TC-413 CRAP entries use the methods that overlap a changed line, complexity from the model first', () => {
  const entries = analyzeCrap(MODEL, [fileDiff('src/com/example/Foo.kt', [7])], []).entries;
  assert.deepEqual(
    entries.map((entry) => [entry.method, entry.complexity, entry.crap]),
    [['b', 4, 6]],
  );
});

test('TC-413 a new method after an old one does not make the old method changed through its Javadoc and its signature', () => {
  const model: CoverageModel = {
    files: [
      {
        path: 'PricingService.java',
        coveredLines: [103, 104, 106],
        missedLines: [90, 91, 93],
        methods: [
          { name: 'isMediumOrder', firstLine: 90, lastLine: 102, lineCoverage: 0, complexity: 4 },
          { name: 'giftWrapCents', firstLine: 103, lastLine: 106, lineCoverage: 1, complexity: 2 },
        ],
      },
    ],
  };
  const added = [95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107];
  assert.deepEqual(analyzeCrap(model, [fileDiff('src/PricingService.java', added)], []).entries.map((entry) => entry.method), ['giftWrapCents']);
  assert.deepEqual(analyzeCrap(model, [fileDiff('src/PricingService.java', [91])], []).entries.map((entry) => entry.method), ['isMediumOrder']);
});

test('TC-414 entries are sorted with the highest CRAP first, and the fix input lists them', () => {
  const model: CoverageModel = {
    files: [
      {
        path: 'A.kt',
        coveredLines: [],
        missedLines: [],
        methods: [
          { name: 'low', firstLine: 1, lastLine: 2, lineCoverage: 1, complexity: 5 },
          { name: 'high', firstLine: 3, lastLine: 4, lineCoverage: 0, complexity: 5 },
          { name: 'mid', firstLine: 5, lastLine: 6, lineCoverage: 0.2, complexity: 3 },
        ],
      },
    ],
  };
  const entries = analyzeCrap(model, [fileDiff('A.kt', [1, 3, 5])], []).entries;
  assert.deepEqual(
    entries.map((entry) => entry.method),
    ['high', 'mid', 'low'],
  );
});

test('TC-413 complexity of the command is used when the model has none', () => {
  const model: CoverageModel = { files: [{ path: 'A.kt', coveredLines: [], missedLines: [], methods: [{ name: 'm', firstLine: 3, lastLine: 9, lineCoverage: 0 }] }] };
  const rows = [{ path: 'src/A.kt', method: 'm', firstLine: 3, complexity: 4 }];
  assert.deepEqual(analyzeCrap(model, [fileDiff('src/A.kt', [4])], rows).entries.map((entry) => entry.crap), [20]);
  assert.deepEqual(analyzeCrap(model, [fileDiff('src/A.kt', [4])], []).entries, []);
});

function logOf(count: number, errorAt: number): string {
  return Array.from({ length: count }, (_, index) => (index + 1 === errorAt ? `line ${String(index + 1)} ERROR boom` : `line ${String(index + 1)} ok`)).join('\n');
}

test('TC-425 a log of 5000 lines gives at most 200 lines with the error and its 5 neighbors', () => {
  const lines = excerpt(logOf(5000, 1200), 200).split('\n');
  assert.ok(lines.length <= 200, String(lines.length));
  for (let number = 1195; number <= 1205; number += 1) assert.ok(lines.some((line) => line.startsWith(`line ${String(number)} `)), `line ${String(number)}`);
  assert.ok(lines.some((line) => line.startsWith('line 5000 ')));
});

test('TC-425 a short log is returned as it is, and an empty log is empty', () => {
  assert.equal(excerpt('a\nb\nc', 200), 'a\nb\nc');
  assert.equal(excerpt('', 200), '');
});

test('TC-425 many errors never give more lines than the limit', () => {
  const text = Array.from({ length: 1000 }, (_, index) => `error ${String(index)}`).join('\n');
  assert.ok(excerpt(text, 50).split('\n').length <= 50);
  assert.ok(excerpt(text, 3).split('\n').length <= 3);
});

test('TC-414 the gate report has the command, the log excerpt and the methods by CRAP, highest first', () => {
  const result: GateResult = {
    gate: 3,
    name: 'Build and tests',
    status: 'FAILED',
    command: 'mvn verify',
    durationMs: 5,
    excerpt: 'boom here',
    reason: 'CRAP',
    checks: [],
    crap: [
      { path: 'A.kt', method: 'high', firstLine: 1, complexity: 9, coverage: 0, crap: 90 },
      { path: 'A.kt', method: 'mid', firstLine: 9, complexity: 5, coverage: 0.5, crap: 8.1 },
    ],
  };
  const report = toReport(result);
  assert.equal(report.command, 'mvn verify');
  assert.match(report.excerpt, /boom here/);
  assert.ok(report.excerpt.indexOf('high') < report.excerpt.indexOf('mid'));
});

test('TC-413 the complexity row of the first line wins over a row of another method with the same name', () => {
  const method = (firstLine: number) => ({ name: 'run', firstLine, lastLine: firstLine + 9, lineCoverage: 0 });
  const model: CoverageModel = { files: [{ path: 'Foo.kt', coveredLines: [], missedLines: [15, 55, 95], methods: [method(10), method(50), method(90)] }] };
  const row = (firstLine: number, complexity: number) => ({ path: 'Foo.kt', method: 'run', firstLine, complexity });
  const analysis = analyzeCrap(model, [fileDiff('Foo.kt', [55, 95])], [row(10, 1), row(50, 20)]);
  // The method at line 90 has no row of its own, and the name does not say which of the two rows is meant.
  assert.deepEqual(analysis.entries.map((entry) => [entry.firstLine, entry.complexity]), [[50, 20]]);
  assert.equal(analysis.unmeasured, 1);
  // A name that only one row of the file has is enough when the lines differ a little.
  assert.deepEqual(analyzeCrap(model, [fileDiff('Foo.kt', [55])], [row(49, 7)]).entries.map((entry) => entry.complexity), [7]);
});
