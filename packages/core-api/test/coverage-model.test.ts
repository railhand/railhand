import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CoverageModelSchema } from '../src/index.ts';

const MODEL = {
  files: [
    {
      path: 'com/example/Foo.kt',
      coveredLines: [1, 2, 3],
      missedLines: [4],
      methods: [{ name: 'bar', firstLine: 1, lastLine: 4, lineCoverage: 0.75, complexity: 2 }],
    },
  ],
};

test('CoverageModelSchema accepts a model with and without complexity', () => {
  assert.equal(CoverageModelSchema.safeParse(MODEL).success, true);
  const noComplexity = { files: [{ ...MODEL.files[0], methods: [{ name: 'bar', firstLine: 1, lastLine: 4, lineCoverage: 1 }] }] };
  assert.equal(CoverageModelSchema.safeParse(noComplexity).success, true);
  assert.equal(CoverageModelSchema.safeParse({ files: [] }).success, true);
});

test('CoverageModelSchema rejects line coverage outside 0 to 1, line numbers below 1 and unknown keys', () => {
  const method = { name: 'bar', firstLine: 1, lastLine: 4, lineCoverage: 1.2 };
  assert.equal(CoverageModelSchema.safeParse({ files: [{ ...MODEL.files[0], methods: [method] }] }).success, false);
  assert.equal(CoverageModelSchema.safeParse({ files: [{ ...MODEL.files[0], coveredLines: [0] }] }).success, false);
  assert.equal(CoverageModelSchema.safeParse({ ...MODEL, extra: 1 }).success, false);
});
