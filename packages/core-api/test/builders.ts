import type { PartRecord, StoryRecord } from '../src/index.ts';

/** A valid part record for tests. */
export function part(overrides: Partial<PartRecord> = {}): PartRecord {
  return {
    number: 1,
    title: 'Add endpoint',
    slug: 'add-endpoint',
    state: 'PLANNING',
    specHash: 'abc123',
    planVersion: 0,
    dependsOn: [],
    counters: { gateRounds: 0, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0 },
    findingFingerprints: [],
    handledThreadIds: [],
    ...overrides,
  };
}

/** A valid story record for tests. */
export function story(overrides: Partial<StoryRecord> = {}): StoryRecord {
  return {
    schemaVersion: 1,
    revision: 3,
    key: 'TASK-0001',
    kind: 'feature',
    state: 'PLANNING',
    owner: 'jdoe',
    priority: 3,
    counters: { refinementRounds: 1, specFixRounds: 0, adviceCalls: 0, restarts: {}, transientRetries: {} },
    expected: { status: 'In Progress', labels: [] },
    knowledgeVersions: { 'profile.md': '2026-10-28' },
    handled: { commentIds: ['c1'], fileHashes: { 'story.md': 'ff00' } },
    due: [{ unit: 'TASK-0001:analyze-requirements:1', time: '2026-10-28T10:00:00Z' }],
    decisions: [],
    history: [{ time: '2026-10-28T09:00:00Z', to: 'ANALYZING', reason: 'start' }],
    parts: [part()],
    ...overrides,
  };
}
