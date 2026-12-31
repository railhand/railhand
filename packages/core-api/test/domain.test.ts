import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { z } from 'zod';
import {
  assertNever,
  ErrorKindSchema,
  formatRepoRef,
  GateIdSchema,
  GateStatusSchema,
  parseRepoRef,
  PartStateSchema,
  RunModeSchema,
  SeveritySchema,
  StoryKindSchema,
  StoryStateSchema,
} from '../src/index.ts';

const CASES: [string, z.ZodType, readonly unknown[]][] = [
  ['StoryKind', StoryKindSchema, ['feature', 'bug', 'review']],
  [
    'StoryState',
    StoryStateSchema,
    [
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
    ],
  ],
  [
    'PartState',
    PartStateSchema,
    [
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
    ],
  ],
  ['Severity', SeveritySchema, ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']],
  ['GateId', GateIdSchema, [0, 1, 2, 3, 4, 5, 6]],
  ['GateStatus', GateStatusSchema, ['PASSED', 'FAILED', 'NOT_VERIFIED', 'ERROR']],
  ['ErrorKind', ErrorKindSchema, ['transient', 'permanent', 'agent', 'unknown']],
  ['RunMode', RunModeSchema, ['local', 'github-actions', 'service']],
];

for (const [name, schema, values] of CASES) {
  test(`TC-101 ${name} parses every value and rejects UNKNOWN`, () => {
    for (const value of values) assert.equal(schema.safeParse(value).success, true, `${name} ${String(value)}`);
    assert.equal(schema.safeParse('UNKNOWN').success, false);
  });
}

test('TC-101 GateId rejects 7 and the string "0"', () => {
  assert.equal(GateIdSchema.safeParse(7).success, false);
  assert.equal(GateIdSchema.safeParse('0').success, false);
});

test('assertNever throws an error that names the value', () => {
  assert.throws(() => assertNever('X' as never), /Unexpected value: X/);
});

test('TC-101 formatRepoRef and parseRepoRef use the form host:owner/name', () => {
  const ref = { hostId: 'public', owner: 'yourcompany', name: 'demo-service' };
  assert.equal(formatRepoRef(ref), 'public:yourcompany/demo-service');
  assert.deepEqual(parseRepoRef('public:yourcompany/demo-service'), ref);
  assert.equal(parseRepoRef('demo-service'), undefined);
  assert.equal(parseRepoRef('public:yourcompany'), undefined);
  assert.equal(parseRepoRef(':o/n'), undefined);
});

test('TC-101 parseRepoRef refuses a dot segment because the name becomes a folder name', () => {
  assert.equal(parseRepoRef('gh:acme/..'), undefined);
  assert.equal(parseRepoRef('gh:../app'), undefined);
  assert.deepEqual(parseRepoRef('gh:acme/app'), { hostId: 'gh', owner: 'acme', name: 'app' });
});
