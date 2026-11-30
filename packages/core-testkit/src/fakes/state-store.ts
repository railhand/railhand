import { parseStoryRecord, type StateStore, type StoryRecord } from '@railhand/core-api';
import { CallLog } from '../util/call-log.ts';

/**
 * An in-memory `StateStore`. It keeps a copy of each record, checks it with `parseStoryRecord`,
 * and increases `record.revision` by one on each save. It changes the revision of the object that the caller passed, too.
 */
export class FakeStateStore implements StateStore {
  readonly calls = new CallLog();
  readonly #records = new Map<string, StoryRecord>();

  load(key: string): Promise<StoryRecord | undefined> {
    this.calls.record('load', key);
    const record = this.#records.get(key);
    return Promise.resolve(record === undefined ? undefined : structuredClone(record));
  }

  save(record: StoryRecord): Promise<void> {
    this.calls.record('save', record.key);
    const checked = parseStoryRecord(record);
    if (checked instanceof Error) return Promise.reject(checked);
    record.revision += 1;
    this.#records.set(record.key, structuredClone(record));
    return Promise.resolve();
  }

  listActive(): Promise<string[]> {
    this.calls.record('listActive');
    const keys = [...this.#records.values()].filter((record) => record.state !== 'DONE' && record.state !== 'CANCELLED').map((record) => record.key);
    return Promise.resolve(keys.sort());
  }

  /** The number of records, active or not. */
  get size(): number {
    return this.#records.size;
  }
}
