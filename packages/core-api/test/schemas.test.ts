import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import {
  AgentResultSchema,
  BestPracticesUpdateSchema,
  FindingsSchema,
  KnowledgeRefreshSchema,
  LeadDecisionSchema,
  outputSchemas,
  PlanSchema,
  PrCommentSchema,
  PrDescriptionSchema,
  RepoKnowledgeSchema,
  RequirementsReviewSchema,
  SpecPartSchema,
  SpecSchema,
} from '../src/index.ts';

const QUESTION = { id: 'Q1', title: 'Currency', context: 'The story has no currency', options: ['order currency', 'EUR'], recommended: 'order currency' };
const FINDING = {
  id: 'F-1',
  severity: 'HIGH',
  ruleId: 'STD-012',
  location: { path: 'src/A.kt', line: 10 },
  quote: 'val x = 1',
  text: 'Magic number',
  fix: 'Use a constant',
};

/** A copy of an object without one key. */
function omit(object: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));
}

const SAMPLES: Record<string, unknown> = {
  'requirements-review': {
    kind: 'feature',
    pullRequestUrl: 'https://github.yourcompany.example/yourcompany/demo/pull/1',
    targetRepository: 'demo-service',
    relatedRepositories: ['common-lib'],
    requirements: [{ id: 'REQ-001', text: 'Add a discount endpoint', acceptanceCriteria: ['It returns 200'] }],
    dorChecks: [{ id: 'DOR-1', passed: true, note: '' }],
    questions: [QUESTION],
    glossaryConflicts: [],
  },
  spec: {
    index: '# Spec',
    parts: [
      {
        number: 1,
        title: 'Add endpoint',
        slug: 'add-endpoint',
        delivers: 'A discount endpoint',
        content: '# Part 1',
        requirementIds: ['REQ-001'],
        acceptanceCriteriaIds: ['AC-001.1'],
        testCaseIds: ['TC-001'],
        dependsOn: [],
      },
    ],
    assumptions: [{ id: 'A-01', text: 'EUR only', default: 'EUR' }],
    questions: [],
  },
  findings: { findings: [FINDING], summary: 'One problem' },
  plan: {
    plan: '# Plan',
    tasks: [{ id: 'T1', title: 'Write test', requirementIds: ['REQ-001'], testCaseIds: ['TC-001'], touches: ['src/A.kt'], dependsOn: [] }],
  },
  'agent-result': { summary: 'Done', changedFiles: ['src/A.kt'], notes: [] },
  'pr-description': { title: 'feat: add endpoint', body: 'Body' },
  'pr-comment': { action: 'fix', reply: 'Fixed' },
  'lead-decision': { action: 'retry-with-hint', reason: 'Flaky', hint: 'Use the cache', waitUntil: '2026-10-28T10:00:00Z', report: 'Report' },
  'repo-knowledge': { profile: 'p', standards: 's', limitations: 'l', glossary: 'g', differences: [] },
  'knowledge-refresh': { changed: true, content: 'new', changeLogLine: 'Updated' },
  'best-practices-update': { changed: true, files: [{ path: 'kotlin/common.md', content: 'x' }], changeLogLine: 'Updated' },
};

test('TC-104 outputSchemas has one schema for each output schema ID', () => {
  assert.deepEqual(Object.keys(outputSchemas).sort(), Object.keys(SAMPLES).sort());
});

for (const [id, sample] of Object.entries(SAMPLES)) {
  test(`TC-104 schema ${id} accepts a valid result and rejects an unknown key`, () => {
    const schema = outputSchemas[id as keyof typeof outputSchemas];
    const result = schema.safeParse(sample);
    assert.ok(result.success, JSON.stringify(result.error?.issues));
    assert.equal(schema.safeParse({ ...(sample as object), unknownKey: 1 }).success, false);
  });

  test(`TC-104 schema ${id} rejects a result with a missing required field`, () => {
    const schema = outputSchemas[id as keyof typeof outputSchemas];
    const [firstKey] = Object.keys(sample as object);
    assert.equal(schema.safeParse(omit(sample as Record<string, unknown>, firstKey ?? '')).success, false);
  });
}

test('TC-105 a finding with an empty ruleId fails with the path findings.0.ruleId', () => {
  const bad = { findings: [{ ...FINDING, ruleId: '' }], summary: 's' };
  const result = FindingsSchema.safeParse(bad);
  assert.equal(result.success, false);
  assert.deepEqual(result.error.issues.map((issue) => issue.path.join('.')), ['findings.0.ruleId']);
});

test('TC-105 a finding without ruleId fails with the path findings.0.ruleId', () => {
  const result = FindingsSchema.safeParse({ findings: [omit(FINDING, 'ruleId')], summary: 's' });
  assert.equal(result.success, false);
  assert.deepEqual(result.error.issues.map((issue) => issue.path.join('.')), ['findings.0.ruleId']);
});

test('findings accept a finding without location and reject an unknown severity', () => {
  assert.equal(FindingsSchema.safeParse({ findings: [omit(FINDING, 'location')], summary: 's' }).success, true);
  assert.equal(FindingsSchema.safeParse({ findings: [{ ...FINDING, severity: 'BLOCKER' }], summary: 's' }).success, false);
  assert.equal(FindingsSchema.safeParse({ findings: [], summary: 's' }).success, true);
});

test('lead-decision hint is limited to 2000 characters and waitUntil must be a UTC time', () => {
  const base = { action: 'wait', reason: 'r', report: 'x' };
  assert.equal(LeadDecisionSchema.safeParse({ ...base, hint: 'a'.repeat(2000) }).success, true);
  assert.equal(LeadDecisionSchema.safeParse({ ...base, hint: 'a'.repeat(2001) }).success, false);
  assert.equal(LeadDecisionSchema.safeParse({ ...base, waitUntil: '2026-10-28T10:00:00+02:00' }).success, false);
  assert.equal(LeadDecisionSchema.safeParse({ ...base, action: 'ignore' }).success, false);
  for (const action of ['retry', 'retry-with-hint', 'replan', 'wait', 'block']) {
    assert.equal(LeadDecisionSchema.safeParse({ ...base, action }).success, true, action);
  }
  // No run continues a session, so the action `fresh-session` does not exist.
  assert.equal(LeadDecisionSchema.safeParse({ ...base, action: 'fresh-session' }).success, false);
});

test('requirement IDs and the other enumerations are checked', () => {
  const review = SAMPLES['requirements-review'] as { requirements: object[] };
  const badId = { ...review, requirements: [{ ...review.requirements[0], id: 'FR-001' }] };
  assert.equal(RequirementsReviewSchema.safeParse(badId).success, false);
  assert.equal(RequirementsReviewSchema.safeParse({ ...review, kind: 'epic' }).success, false);
  assert.equal(PrCommentSchema.safeParse({ action: 'ignore', reply: '' }).success, false);
  assert.equal(PrCommentSchema.safeParse({ action: 'reply', reply: '' }).success, true);
});

test('TC-354 PrCommentSchema accepts optional boolean needsHuman and rejects other types', () => {
  assert.equal(PrCommentSchema.safeParse({ action: 'reply', reply: 'No.', needsHuman: true }).success, true);
  assert.equal(PrCommentSchema.safeParse({ action: 'reply', reply: 'Ok.', needsHuman: false }).success, true);
  assert.equal(PrCommentSchema.safeParse({ action: 'fix', reply: 'Done.' }).success, true);
  assert.equal(PrCommentSchema.safeParse({ action: 'reply', reply: 'No.', needsHuman: 'yes' }).success, false);
});

test('the typed schemas accept arrays that are empty and optional fields that are missing', () => {
  assert.equal(AgentResultSchema.safeParse({ summary: 's', changedFiles: [], notes: [], planProblem: { reason: 'r', missing: ['Foo'] } }).success, true);
  assert.equal(AgentResultSchema.safeParse({ summary: 's', changedFiles: [], notes: [], planProblem: { reason: 'r' } }).success, false);
  assert.equal(KnowledgeRefreshSchema.safeParse({ changed: false }).success, true);
  assert.equal(BestPracticesUpdateSchema.safeParse({ changed: false, files: [] }).success, true);
  assert.equal(PlanSchema.safeParse({ plan: '', tasks: [] }).success, true);
  assert.equal(PrDescriptionSchema.safeParse({ title: 't' }).success, false);
  assert.equal(RepoKnowledgeSchema.safeParse({ profile: 'p' }).success, false);
  assert.equal(SpecSchema.safeParse({ index: '', parts: [], assumptions: [], questions: [] }).success, true);
});

test('TC-104 the JSON Schema of an agent result tells the agent that notes is a list and not one text', () => {
  const json = z.toJSONSchema(AgentResultSchema) as { properties: Record<'notes' | 'changedFiles', { description?: string } | undefined> };
  assert.match(json.properties.notes?.description ?? '', /list of short texts.*empty list/i);
  assert.match(json.properties.changedFiles?.description ?? '', /list of paths/i);
});

const PART = { number: 1, title: 'Add endpoint', slug: 'add-endpoint', delivers: 'x', content: 'y', requirementIds: [], acceptanceCriteriaIds: [], testCaseIds: [], dependsOn: [] };

test('the part slug accepts lower case words with hyphens', () => {
  for (const slug of ['add-endpoint', 'a', 'part-2', 'x'.repeat(63)]) assert.equal(SpecPartSchema.safeParse({ ...PART, slug }).success, true, slug);
});

test('the part slug rejects separators, dots, absolute paths, spaces, upper case and long text', () => {
  const bad = ['', '..', 'x/../../y', '../x', '/etc/x', 'a\\b', 'a.b', 'a b', 'Upper', '-start', 'a\0b', 'x'.repeat(64)];
  for (const slug of bad) assert.equal(SpecPartSchema.safeParse({ ...PART, slug }).success, false, JSON.stringify(slug));
});
