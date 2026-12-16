import type { StateStore, StoryRecord } from '@railhand/core-api';
import { attach } from './attachments.ts';
import { HISTORY_FILE, HISTORY_KEEP, PROPERTY, assertPropertySize, putProperty, readTracked, skipBadProperty, type StoryProperty } from './properties.ts';
import { readFields } from './read.ts';
import { labelJql, searchAll } from './search.ts';
import type { JiraSession } from './session.ts';

const TERMINAL = new Set(['DONE', 'CANCELLED']);

/**
 * Reads the full history from the attachment `state-history.json`. `undefined` when it is missing or not valid.
 * Old copies can stay after a failed delete, so the copy with the highest ID is the newest. History only grows,
 * so a copy that is longer than `total` (the property write failed after the upload) is cut to `total`.
 */
async function readHistory(session: JiraSession, key: string, total: number): Promise<StoryRecord['history'] | undefined> {
  const copies = (await readFields(session, key, 'attachment')).fields.attachment?.filter((entry) => entry.filename === HISTORY_FILE) ?? [];
  const file = copies.sort((a, b) => Number(b.id) - Number(a.id))[0];
  if (file === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(await session.client.download(`/rest/api/3/attachment/content/${encodeURIComponent(file.id)}`)));
    return Array.isArray(parsed) && parsed.length >= total ? (parsed.slice(0, total) as StoryRecord['history']) : undefined;
  } catch {
    return undefined;
  }
}

/** The `StateStore` of Jira Cloud (adapter `jira`): the record is the issue property `railhand` (FR-1802). */
export class JiraStateStore implements StateStore {
  readonly session: JiraSession;
  /** The history length that was last written to the attachment, per key, to save an upload. */
  private readonly written = new Map<string, number>();
  private readonly finished = new Set<string>();

  constructor(session: JiraSession) {
    this.session = session;
  }

  async load(key: string): Promise<StoryRecord | undefined> {
    const property = await readTracked(this.session, key);
    if (property?.kind !== 'story' || property.record === undefined) return undefined;
    const parsed = this.session.ctx.records.parseStoryRecord(property.record);
    if (parsed instanceof Error) throw parsed;
    const total = property.historyTotal ?? parsed.history.length;
    if (total > parsed.history.length) {
      const full = await readHistory(this.session, key, total);
      if (full === undefined) this.session.ctx.logger.warn('The history attachment is missing or not valid, so only the last entries are loaded', { key, total });
      else parsed.history = full;
    }
    this.written.set(key, parsed.history.length);
    return parsed;
  }

  /**
   * Writes the property with the record and the last 20 history entries, and the full history as the attachment
   * (AC-1802.1). A property over 32768 bytes after the cut fails with kind `permanent` and the size (AC-1802.2).
   * The attachment goes first, so a reader never sees a cut history without its attachment.
   */
  async save(record: StoryRecord): Promise<void> {
    const revision = record.revision + 1;
    const full = record.history;
    const value: StoryProperty = {
      schemaVersion: 1,
      kind: 'story',
      owner: record.owner,
      historyTotal: full.length,
      record: { ...record, revision, history: full.slice(-HISTORY_KEEP) },
    };
    assertPropertySize(this.session, record.key, PROPERTY, value, ` This is after the history is cut to ${String(HISTORY_KEEP)} entries.`);
    if (full.length > HISTORY_KEEP && this.written.get(record.key) !== full.length) {
      await attach(this.session, record.key, [{ name: HISTORY_FILE, content: JSON.stringify(full, null, 2), mimeType: 'application/json' }]);
    }
    await putProperty(this.session, record.key, PROPERTY, value);
    this.written.set(record.key, full.length);
    record.revision = revision;
    this.session.tracked.set(record.key, { kind: 'story', owner: record.owner, recorded: true });
    if (TERMINAL.has(record.state)) this.finished.add(record.key);
    else this.finished.delete(record.key);
  }

  /** The stories that have a record and are not `DONE` or `CANCELLED`. */
  async listActive(): Promise<string[]> {
    const issues = await searchAll(this.session, labelJql(this.session.jira.label), ['summary'], true);
    const active: string[] = [];
    for (const issue of issues) {
      if (this.finished.has(issue.key) || this.session.tracked.get(issue.key)?.kind === 'part') continue;
      let property;
      try {
        property = await readTracked(this.session, issue.key);
      } catch (error) {
        skipBadProperty(this.session, error);
        continue;
      }
      if (property?.kind !== 'story' || property.record === undefined) continue;
      const state = (property.record as { state?: string }).state;
      if (state !== undefined && TERMINAL.has(state)) this.finished.add(issue.key);
      else active.push(issue.key);
    }
    return active;
  }
}
