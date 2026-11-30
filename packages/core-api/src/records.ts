import { z } from 'zod';
import { ErrorKindSchema, PartStateSchema, StoryKindSchema, StoryStateSchema } from './domain.ts';
import { OrchError } from './errors.ts';
import { LeadDecisionActionSchema } from './schemas/lead-decision.ts';

/** The version of the records that this code writes and reads. */
export const RECORD_SCHEMA_VERSION = 1;

const IsoTime = z.iso.datetime();
const Count = z.number().int().min(0);

/** The status and the own labels that the orchestrator set last (principle 10). */
export const ExpectedStatusSchema = z.strictObject({
  status: z.string(),
  labels: z.array(z.string()).optional(),
});
export type ExpectedStatus = z.infer<typeof ExpectedStatusSchema>;

/** The counters of one part. */
export const PartCountersSchema = z.strictObject({
  gateRounds: Count,
  ciRounds: Count,
  botRounds: Count,
  rebaseRounds: Count,
  replans: Count,
});

/** The persisted record of one part. */
export const PartRecordSchema = z.strictObject({
  number: z.number().int().min(1),
  title: z.string(),
  slug: z.string(),
  subTaskKey: z.string().optional(),
  state: PartStateSchema,
  stateBefore: PartStateSchema.optional(),
  specHash: z.string(),
  planVersion: Count,
  branch: z.string().optional(),
  pr: z.strictObject({ number: z.number().int().min(1), url: z.string() }).optional(),
  /** Numbers of the parts that block this one. */
  dependsOn: z.array(z.number().int().min(1)),
  counters: PartCountersSchema,
  sessionId: z.string().optional(),
  findingFingerprints: z.array(z.string()),
  handledThreadIds: z.array(z.string()),
  /** Added by T-01: the status that the tracker showed for the sub-task after the last write. */
  expected: ExpectedStatusSchema.optional(),
  /** Added by T-01: true for a part that a changed spec removed. Removed parts do not count. */
  removed: z.boolean().optional(),
});
export type PartRecord = z.infer<typeof PartRecordSchema>;

/** One saved decision of the Team Lead. It is saved before the action runs (AC-704.7). */
export const DecisionRecordSchema = z.strictObject({
  time: IsoTime,
  unit: z.string(),
  /** The rule ID, for example `LEAD-TRANSIENT`, or `ai`. */
  rule: z.string(),
  action: LeadDecisionActionSchema,
  reason: z.string(),
  hint: z.string().optional(),
  waitUntil: IsoTime.optional(),
  /** True after the action ran, so a restart does not run it again. */
  applied: z.boolean().optional(),
});
export type DecisionRecord = z.infer<typeof DecisionRecordSchema>;

/** The last failure of a story, to find a failure that comes back (AC-704.5). */
export const LastFailureSchema = z.strictObject({
  unit: z.string(),
  step: z.string(),
  kind: ErrorKindSchema,
  fingerprint: z.string(),
  time: IsoTime,
});
export type LastFailure = z.infer<typeof LastFailureSchema>;

/** One state change of a story. `from` is missing in the first entry. */
export const HistoryEntrySchema = z.strictObject({
  time: IsoTime,
  from: StoryStateSchema.optional(),
  to: StoryStateSchema,
  reason: z.string(),
});
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

/** The persisted record of one story. */
export const StoryRecordSchema = z.strictObject({
  schemaVersion: z.literal(RECORD_SCHEMA_VERSION),
  /** Grows by one with each save. */
  revision: Count,
  key: z.string().min(1),
  kind: StoryKindSchema,
  state: StoryStateSchema,
  stateBefore: StoryStateSchema.optional(),
  owner: z.string(),
  /** 1 is the highest priority, 5 the lowest. */
  priority: z.number().int().min(1).max(5),
  /** The target repository as `host:owner/name`. */
  repository: z.string().optional(),
  pullRequestUrl: z.string().optional(),
  counters: z.strictObject({
    refinementRounds: Count,
    specFixRounds: Count,
    adviceCalls: Count,
    /** Restarts per unit ID. */
    restarts: z.record(z.string(), Count),
    /** Transient retries per unit family (the unit ID without the round). A family is removed when it ends well or its retry limit blocks. Old records have no value, so the default is an empty map. */
    transientRetries: z.record(z.string(), Count).default({}),
  }),
  costUsd: z.number().min(0).optional(),
  expected: ExpectedStatusSchema,
  /** The `updated` value of each knowledge file that the story uses. */
  knowledgeVersions: z.record(z.string(), z.string()),
  handled: z.strictObject({
    commentIds: z.array(z.string()),
    /** SHA-256 of each person file. */
    fileHashes: z.record(z.string(), z.string()),
    /** Added by T-01: modification time (Unix milliseconds) of each person file. */
    fileMtimes: z.record(z.string(), z.number()).optional(),
  }),
  due: z.array(z.strictObject({ unit: z.string(), time: IsoTime })),
  lastFailure: LastFailureSchema.optional(),
  /** The last 20 decisions. */
  decisions: z.array(DecisionRecordSchema),
  history: z.array(HistoryEntrySchema),
  parts: z.array(PartRecordSchema),
});
export type StoryRecord = z.infer<typeof StoryRecordSchema>;

function schemaVersionOf(json: unknown): unknown {
  return typeof json === 'object' && json !== null ? (json as { schemaVersion?: unknown }).schemaVersion : undefined;
}

/**
 * Checks a persisted story record (FR-109).
 * Returns an `OrchError` of kind `permanent` for a newer `schemaVersion` and for any other schema error.
 */
export function parseStoryRecord(json: unknown): StoryRecord | OrchError {
  const version = schemaVersionOf(json);
  if (typeof version === 'number' && version > RECORD_SCHEMA_VERSION) {
    return new OrchError(
      'permanent',
      `The record has schemaVersion ${String(version)} but this version of railhand knows only ${String(RECORD_SCHEMA_VERSION)}. Update railhand.`,
      { system: 'records', details: { schemaVersion: version, supported: RECORD_SCHEMA_VERSION } },
    );
  }
  const result = StoryRecordSchema.safeParse(json);
  if (result.success) return result.data;
  const issues = result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`);
  return new OrchError('permanent', `The story record is not valid. ${issues.join(', ')}`, { system: 'records', details: { issues } });
}
