import { z } from 'zod';
import type { JiraSession, Tracked } from './session.ts';

/** The issue property of the orchestrator on a story and on a sub-task (FR-1802). */
export const PROPERTY = 'railhand';
/** The issue property that marks the links that the orchestrator created (AC-1807.2). */
export const LINKS_PROPERTY = 'railhand-links';
/** The Jira limit of a property value in bytes. */
export const MAX_PROPERTY_BYTES = 32768;
/** The history entries that stay in the property (D-22). */
export const HISTORY_KEEP = 20;
/** The attachment with the full history (D-22). */
export const HISTORY_FILE = 'state-history.json';

/** The value of the property on a story. `record` is missing between `acceptStart` and the first save. */
const StoryPropertySchema = z.object({
  schemaVersion: z.literal(1),
  kind: z.literal('story'),
  owner: z.string(),
  /** True when the owner added the story by name, so it stays with the owner without being the assignee. */
  added: z.boolean().optional(),
  /** The length of the full history, so `load` knows when to read the attachment. */
  historyTotal: z.number().int().nonnegative().optional(),
  record: z.unknown().optional(),
});

/** The value of the property on a sub-task (AC-1802.3). */
const PartPropertySchema = z.object({
  schemaVersion: z.literal(1),
  kind: z.literal('part'),
  storyKey: z.string(),
  number: z.number().int(),
  state: z.string(),
  specHash: z.string(),
});

const TrackedPropertySchema = z.discriminatedUnion('kind', [StoryPropertySchema, PartPropertySchema]);

/** The value of the property `railhand-links`: the blockers whose link the orchestrator made (AC-1807.2). */
const LinksPropertySchema = z.object({
  schemaVersion: z.literal(1),
  /** The keys of the issues that block this one, for links that the orchestrator created. */
  blockedBy: z.array(z.string()),
});

/** The story states that end a story. A set of `unknown`, because the record of a property is not parsed here. */
const FINAL_STATES = new Set<unknown>(['DONE', 'CANCELLED']);

/** True for the record of a story that is `DONE` or `CANCELLED`. */
export function isFinished(record: unknown): boolean {
  return typeof record === 'object' && record !== null && 'state' in record && FINAL_STATES.has(record.state);
}

export type StoryProperty = z.infer<typeof StoryPropertySchema>;
export type PartProperty = z.infer<typeof PartPropertySchema>;
export type TrackedProperty = z.infer<typeof TrackedPropertySchema>;
export type LinksProperty = z.infer<typeof LinksPropertySchema>;

const propertyPath = (key: string, name: string): string => `/rest/api/3/issue/${encodeURIComponent(key)}/properties/${encodeURIComponent(name)}`;

/** Reads the value of an issue property. A missing property or issue gives `undefined`. */
export async function readProperty(session: JiraSession, key: string, name: string): Promise<unknown> {
  const answer = await session.client.jsonOrUndefined<{ value?: unknown }>('jira', 'GET', propertyPath(key, name));
  return answer?.value;
}

/** The size of a value as Jira counts it: the bytes of its JSON text. */
export function propertyBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

/** A value over the limit is a `permanent` error that names the size (AC-1802.2). `note` is added to the message. */
export function assertPropertySize(session: JiraSession, key: string, name: string, value: unknown, note = ''): void {
  const bytes = propertyBytes(value);
  if (bytes > MAX_PROPERTY_BYTES) {
    throw session.ctx.error('permanent', `The property ${name} of ${key} has ${String(bytes)} bytes. Jira accepts at most ${String(MAX_PROPERTY_BYTES)}.${note}`, { key, bytes, limit: MAX_PROPERTY_BYTES });
  }
}

/** Writes an issue property without a size check. Call `assertPropertySize` before. */
export async function putProperty(session: JiraSession, key: string, name: string, value: unknown): Promise<void> {
  await session.client.json('jira', 'PUT', propertyPath(key, name), { body: value });
}

/** Checks the size and writes an issue property. */
export async function writeProperty(session: JiraSession, key: string, name: string, value: unknown): Promise<void> {
  assertPropertySize(session, key, name, value);
  await putProperty(session, key, name, value);
}

/**
 * Checks the value of a property with its schema (D-20). A newer `schemaVersion` and a value of an unknown shape
 * are `permanent` errors, so the module never treats such an issue as new and never overwrites its property.
 */
function parseProperty<T>(session: JiraSession, key: string, name: string, schema: z.ZodType<T>, value: unknown): T {
  const version = typeof value === 'object' && value !== null && 'schemaVersion' in value ? value.schemaVersion : undefined;
  if (typeof version === 'number' && version > 1) {
    throw session.ctx.error('permanent', `The property ${name} of ${key} has schemaVersion ${String(version)}. This module reads version 1. Update railhand.`, { key, property: name, schemaVersion: version });
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue === undefined ? '' : ` (${issue.path.join('.') || 'value'}: ${issue.message})`;
    throw session.ctx.error('permanent', `The property ${name} of ${key} has a shape that this module does not know${where}. Fix or remove the property.`, { key, property: name });
  }
  return result.data;
}

function summary(property: TrackedProperty): Tracked {
  return property.kind === 'story'
    ? { kind: 'story', owner: property.owner, recorded: property.record !== undefined, added: property.added === true }
    : { kind: 'part', storyKey: property.storyKey, number: property.number };
}

/**
 * Skips an issue whose property `railhand` has a newer `schemaVersion` or a shape that the module does not know (AC-1802.4, OD-09).
 * Writes a warning that names the issue and goes on, so one bad property does not stop the other stories.
 * Another error is thrown again.
 */
export function skipBadProperty(session: JiraSession, error: unknown): void {
  if (!session.ctx.isOrchError(error) || error.kind !== 'permanent' || typeof error.details?.property !== 'string') throw error;
  const { property } = error.details;
  session.ctx.logger.warn('The issue is skipped because its property cannot be read. Fix or remove the property by hand', { key: error.details.key, property, reason: error.message });
}

/** Reads the property of the orchestrator on an issue and remembers it. `undefined` means the issue is not tracked. */
export async function readTracked(session: JiraSession, key: string): Promise<TrackedProperty | undefined> {
  const value = await readProperty(session, key, PROPERTY);
  if (value === undefined) return undefined;
  const property = parseProperty(session, key, PROPERTY, TrackedPropertySchema, value);
  session.tracked.set(key, summary(property));
  return property;
}

/** The blocker keys in the property `railhand-links`. A missing property is an empty list. */
export async function readLinks(session: JiraSession, key: string): Promise<string[]> {
  const value = await readProperty(session, key, LINKS_PROPERTY);
  return value === undefined ? [] : parseProperty(session, key, LINKS_PROPERTY, LinksPropertySchema, value).blockedBy;
}
