import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PartRecord, PartState, StoryState } from '@railhand/core-api';
import { deriveStoryState } from '../../src/workflow/derive.ts';
import { addWorkingDays } from '../../src/workflow/working-days.ts';
import { buildPartRecord } from '../builders.ts';

function parts(...states: (PartState | [PartState, PartState])[]): PartRecord[] {
  return states.map((entry, index) => {
    const [state, before] = Array.isArray(entry) ? entry : [entry, undefined];
    return buildPartRecord({ number: index + 1, state, ...(before === undefined ? {} : { stateBefore: before }) });
  });
}

test('TC-331 the story state comes from its parts', () => {
  const cases: { own: StoryState; parts: PartRecord[]; expected: StoryState }[] = [
    { own: 'PLANNING', parts: parts('PLANNED', 'PLAN_REVIEW'), expected: 'PLANNING' },
    { own: 'PLANNING', parts: parts('CODING', 'PLANNED'), expected: 'IMPLEMENTING' },
    { own: 'IMPLEMENTING', parts: parts('HUMAN_REVIEW', 'DONE'), expected: 'HUMAN_REVIEW' },
    { own: 'HUMAN_REVIEW', parts: parts('DONE', 'DONE'), expected: 'DONE' },
    { own: 'IMPLEMENTING', parts: parts(['BLOCKED', 'PLANNED'], 'PLANNED'), expected: 'PLANNING' },
    { own: 'NEEDS_REFINEMENT', parts: parts('CODING', 'PLANNED'), expected: 'NEEDS_REFINEMENT' },
    { own: 'SPEC_REVIEW', parts: parts('CODING', 'PLANNED'), expected: 'SPEC_REVIEW' },
    { own: 'PLANNING', parts: [], expected: 'PLANNING' },
  ];
  for (const entry of cases) assert.equal(deriveStoryState(entry.own, entry.parts), entry.expected, `${entry.own} with ${entry.parts.map((part) => part.state).join(', ')}`);
});

test('TC-331 removed parts do not count and a story that is blocked or cancelled keeps its state', () => {
  const removed = buildPartRecord({ number: 3, state: 'CODING', removed: true });
  assert.equal(deriveStoryState('PLANNING', [...parts('DONE', 'DONE'), removed]), 'DONE');
  assert.equal(deriveStoryState('PLANNING', [removed]), 'PLANNING');
  assert.equal(deriveStoryState('BLOCKED', parts('CODING')), 'BLOCKED');
  assert.equal(deriveStoryState('CANCELLED', parts('CODING')), 'CANCELLED');
  assert.equal(deriveStoryState('ANALYZING', parts('CODING')), 'ANALYZING');
  assert.equal(deriveStoryState('SPEC_DRAFTING', parts('CODING')), 'SPEC_DRAFTING');
  assert.equal(deriveStoryState('PLANNING', parts(['BLOCKED', 'HUMAN_REVIEW'], 'DONE')), 'HUMAN_REVIEW');
  assert.equal(deriveStoryState('PLANNING', parts(['BLOCKED', 'DONE'], 'DONE')), 'DONE');
  assert.equal(deriveStoryState('PLANNING', parts('CANCELLED', 'CODING')), 'IMPLEMENTING');
});

test('TC-311 working days skip Saturday and Sunday and keep the time of the day', () => {
  const at = (iso: string, days: number): string => addWorkingDays(new Date(iso), days).toISOString();
  assert.equal(at('2026-10-30T10:00:00.000Z', 2), '2026-11-03T10:00:00.000Z');
  assert.equal(at('2026-10-28T10:00:00.000Z', 2), '2026-10-30T10:00:00.000Z');
  assert.equal(at('2026-10-31T10:00:00.000Z', 1), '2026-11-02T10:00:00.000Z');
  assert.equal(at('2026-11-01T08:30:00.000Z', 1), '2026-11-02T08:30:00.000Z');
  assert.equal(at('2026-10-28T10:00:00.000Z', 0), '2026-10-28T10:00:00.000Z');
  assert.equal(at('2026-10-28T10:00:00.000Z', 7), '2026-11-06T10:00:00.000Z');
});
