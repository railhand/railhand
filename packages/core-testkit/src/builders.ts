import type {
  AgentRunInput,
  Incident,
  Notification,
  PartRecord,
  QuestionRound,
  SpecFiles,
  StartRequest,
  StoryRecord,
  SubTaskInput,
} from '@railhand/core-api';

/** A valid part record. */
export function buildPartRecord(overrides: Partial<PartRecord> = {}): PartRecord {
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

/** A valid story record. */
export function buildStoryRecord(overrides: Partial<StoryRecord> = {}): StoryRecord {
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
    parts: [buildPartRecord()],
    ...overrides,
  };
}

/** A valid notification. */
export function buildNotification(overrides: Partial<Notification> = {}): Notification {
  return {
    kind: 'questions',
    storyKey: 'TASK-0001',
    title: 'Questions for TASK-0001',
    action: 'Answer the questions',
    where: 'stories/TASK-0001/questions.md',
    recipients: [{ id: 'jdoe', name: 'Jane Doe', email: 'jdoe@yourcompany.example' }],
    ...overrides,
  };
}

/** A valid incident for a `LeadAdvisor`. */
export function buildIncident(overrides: Partial<Incident> = {}): Incident {
  return {
    story: 'TASK-0001',
    part: 1,
    step: 'fix-gate',
    state: 'FIXING',
    errorKind: 'agent',
    message: 'The agent stalled',
    logExcerpt: 'last lines of the log',
    counters: { gateRounds: 2 },
    limitsLeft: { gateRounds: 1 },
    lastDecisions: [],
    allowedActions: ['retry', 'retry-with-hint', 'block'],
    ...overrides,
  };
}

/** What `buildAgentRunInput` needs. Only the two folders are required. */
export interface AgentRunInputOptions extends Partial<Omit<AgentRunInput, 'unit'>> {
  runDir: string;
  cwd: string;
  promptId?: string;
  partNumber?: number;
  round?: number;
  storyKey?: string;
}

/** A valid `AgentRunInput`. The unit ID follows `<story key>[-<part NN>]:<prompt id>:<round>`. */
export function buildAgentRunInput(options: AgentRunInputOptions): AgentRunInput {
  const { promptId = 'analyze-requirements', partNumber, round = 1, storyKey = 'TASK-0001', ...rest } = options;
  const part = partNumber === undefined ? '' : `-${String(partNumber).padStart(2, '0')}`;
  return {
    unit: { id: `${storyKey}${part}:${promptId}:${String(round)}`, promptId, ...(partNumber === undefined ? {} : { partNumber }), round },
    promptFile: `${options.runDir}/prompt.md`,
    toolProfile: 'read-only',
    maxTurns: 10,
    maxCostUsd: 1,
    timeoutMs: 60000,
    stallMs: 30000,
    env: {},
    onOutput: () => undefined,
    ...rest,
  };
}

/** A valid start request. */
export function buildStartRequest(overrides: Partial<StartRequest> = {}): StartRequest {
  return { ref: 'inbox/story-1.md', title: 'Add a health endpoint', kind: 'feature', owner: 'jdoe', priority: 3, ...overrides };
}

/** A valid input for `upsertSubTask`. */
export function buildSubTaskInput(number: number, overrides: Partial<SubTaskInput> = {}): SubTaskInput {
  return {
    number,
    title: `[AI] ${String(number).padStart(2, '0')} Part ${String(number)}`,
    description: 'Goal: add the endpoint. Requirements: REQ-001.',
    state: 'PLANNING',
    specHash: 'abc123',
    requirementIds: ['REQ-001'],
    dependsOn: [],
    ...overrides,
  };
}

/** A valid spec with two parts. */
export function buildSpecFiles(overrides: Partial<SpecFiles> = {}): SpecFiles {
  return {
    index: '# Spec\n\nReview first.\n',
    parts: [
      { number: 1, title: 'Add endpoint', slug: 'add-endpoint', content: '# Part 1\n\nDelivers: endpoint.\n' },
      { number: 2, title: 'Add tests', slug: 'add-tests', content: '# Part 2\n\nDelivers: tests.\n' },
    ],
    clarifications: '# Decisions\n',
    ...overrides,
  };
}

/** A valid round of questions. */
export function buildQuestionRound(round = 1, overrides: Partial<QuestionRound> = {}): QuestionRound {
  return {
    round,
    marker: `railhand:TASK-0001:round-${String(round)}`,
    questions: [{ id: 'Q-1', title: 'Which currency?', context: 'The amount has no currency.', options: ['USD', 'EUR'], recommended: 'USD' }],
    ...overrides,
  };
}
