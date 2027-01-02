import type { StateStore, StoryRecord } from '@railhand/core-api';
import { attach } from './attachments.ts';
import { markFinished } from './labels.ts';
import { isMine } from './ownership.ts';
import { HISTORY_FILE, HISTORY_KEEP, PROPERTY, assertPropertySize, isFinished, putProperty, readTracked, skipBadProperty, type StoryProperty } from './properties.ts';
import { readFields } from './read.ts';
import { labelJql, searchAll } from './search.ts';
import type { JiraSession } from './session.ts';

/**
 * Reads one copy of `state-history.json` and gives the record with this history. `undefined` when the file is gone
 * (HTTP 404) or its content does not fit the record. Every other error of the download is thrown, so a short outage
 * never looks like a missing history. A missing history would make the next `save` delete the good copies.
 */
async function readCopy(session: JiraSession, record: StoryRecord, id: string, total: number): Promise<StoryRecord | undefined> {
  let bytes: Uint8Array;
  try {
    bytes = await session.client.download(`/rest/api/3/attachment/content/${encodeURIComponent(id)}`);
  } catch (error) {
    if (session.ctx.isOrchError(error) && error.httpStatus === 404) return undefined;
    throw error;
  }
  let history: unknown;
  try {
    history = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
  if (!Array.isArray(history) || history.length < total) return undefined;
  // Every person who may attach a file can upload one with this name, so the entries are checked like the property.
  const full = session.ctx.records.parseStoryRecord({ ...record, history: history.slice(0, total) });
  return full instanceof Error ? undefined : full;
}

/**
 * Reads the record with the full history from the newest valid copy of `state-history.json`. `undefined` when there
 * is none. Old copies can stay after a failed delete, so the copy with the highest ID is the newest. History only
 * grows, so a copy that is longer than `total` (the property write failed after the upload) is cut to `total`.
 */
async function readFullRecord(session: JiraSession, key: string, record: StoryRecord, total: number): Promise<StoryRecord | undefined> {
  const attachments = (await readFields(session, key, 'attachment')).fields.attachment ?? [];
  const copies = attachments.filter((entry) => entry.filename === HISTORY_FILE).sort((a, b) => Number(b.id) - Number(a.id));
  for (const file of copies) {
    const full = await readCopy(session, record, file.id, total);
    if (full !== undefined) return full;
    session.ctx.logger.warn('A copy of the history attachment cannot be used', { key, id: file.id });
  }
  return undefined;
}

/** The `StateStore` of Jira Cloud (adapter `jira`): the record is the issue property `railhand` (FR-1802). */
export class JiraStateStore implements StateStore {
  readonly session: JiraSession;
  /** The history length that was last written to the attachment, per key, to save an upload. */
  private readonly written = new Map<string, number>();
  private readonly finished = new Set<string>();
  /** The stories of another account that are assigned to this one and that the log already names. */
  private readonly foreign = new Set<string>();

  constructor(session: JiraSession) {
    this.session = session;
  }

  async load(key: string): Promise<StoryRecord | undefined> {
    const property = await readTracked(this.session, key);
    if (property?.kind !== 'story' || property.record === undefined) return undefined;
    const parsed = this.session.ctx.records.parseStoryRecord(property.record);
    if (parsed instanceof Error) throw parsed;
    const total = property.historyTotal ?? parsed.history.length;
    let loaded = parsed;
    if (total > parsed.history.length) {
      const full = await readFullRecord(this.session, key, parsed, total);
      if (full === undefined) this.session.ctx.logger.warn('The history attachment is missing or not valid, so only the last entries are loaded', { key, total });
      else loaded = full;
    }
    this.written.set(key, loaded.history.length);
    return loaded;
  }

  /**
   * Writes the property with the record and the last 20 history entries, and the full history as the attachment
   * (AC-1802.1). A property over 32768 bytes after the cut fails with kind `permanent` and the size (AC-1802.2).
   * The attachment goes first, so a reader never sees a cut history without its attachment.
   * The first save of a finished record also changes the label of the issue (AC-1802.6).
   */
  async save(record: StoryRecord): Promise<void> {
    const revision = record.revision + 1;
    const full = record.history;
    // The flag is not part of the record. Every write of the property must keep it.
    const added = this.session.tracked.get(record.key)?.added === true;
    const value: StoryProperty = {
      schemaVersion: 1,
      kind: 'story',
      owner: record.owner,
      ...(added ? { added } : {}),
      historyTotal: full.length,
      record: { ...record, revision, history: full.slice(-HISTORY_KEEP) },
    };
    assertPropertySize(this.session, record.key, PROPERTY, value, ` This is after the history is cut to ${String(HISTORY_KEEP)} entries.`);
    // Read before the write: a `listActive` that runs at the same time can see the new state and remember the story.
    const wasFinished = this.finished.has(record.key);
    if (full.length > HISTORY_KEEP && this.written.get(record.key) !== full.length) {
      await attach(this.session, record.key, [{ name: HISTORY_FILE, content: JSON.stringify(full, null, 2), mimeType: 'application/json' }]);
    }
    await putProperty(this.session, record.key, PROPERTY, value);
    this.written.set(record.key, full.length);
    record.revision = revision;
    this.session.tracked.set(record.key, { kind: 'story', owner: record.owner, recorded: true, added });
    if (!isFinished(record)) {
      this.finished.delete(record.key);
      return;
    }
    this.finished.add(record.key);
    // The later saves of a finished story would only send the same edit again.
    if (!wasFinished) await markFinished(this.session, record.key);
  }

  /** Says once why a story that is assigned to this account is not worked on. */
  private reportForeign(key: string): void {
    if (this.foreign.has(key)) return;
    this.foreign.add(key);
    this.session.ctx.logger.warn('The story is assigned to you, but another account started it, so this orchestrator does not work on it', { key });
  }

  /** The stories that have a record and are not `DONE` or `CANCELLED`, in `local` mode only those of `isMine` (AC-1801.31). */
  async listActive(): Promise<string[]> {
    const issues = await searchAll(this.session, labelJql(this.session.jira.label), ['summary', 'assignee'], true);
    const me = await this.session.localAccountId();
    const active: string[] = [];
    for (const issue of issues) {
      if (this.finished.has(issue.key) || this.session.tracked.get(issue.key)?.kind === 'part') continue;
      if (await this.isListed(issue.key, issue.fields.assignee?.accountId, me)) active.push(issue.key);
    }
    return active;
  }

  /**
   * True when `listActive` gives the issue. An issue with a property that cannot be read is listed too, so the tick reports
   * it (AC-1802.36). Its state is not known, so then only the assignee says whose story it is.
   */
  private async isListed(key: string, assignee: string | undefined, me: string | undefined): Promise<boolean> {
    const isOwn = (): boolean => me === undefined || isMine(me, assignee, this.session.tracked.get(key));
    let property;
    try {
      property = await readTracked(this.session, key);
    } catch (error) {
      skipBadProperty(this.session, error);
      return isOwn();
    }
    if (property?.kind !== 'story' || property.record === undefined) return false;
    if (isFinished(property.record)) {
      this.finished.add(key);
      return false;
    }
    if (isOwn()) return true;
    if (assignee === me) this.reportForeign(key);
    return false;
  }
}
