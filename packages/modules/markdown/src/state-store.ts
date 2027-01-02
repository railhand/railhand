import { join } from 'node:path';
import type { StateStore, StoryRecord } from '@railhand/core-api';
import { mkdir } from 'node:fs/promises';
import { nowIso, permanent, type Env } from './env.ts';
import { listNames, readRaw, writeText } from './files.ts';
import { checkedKey, checkedStoryKey } from './keys.ts';
import { parseKey } from './layout.ts';
import { nextAction, renderStatus } from './status.ts';

/** The number of the newest question round of a story folder. */
export async function latestRound(dir: string): Promise<number | undefined> {
  let highest: number | undefined;
  for (const name of await listNames(join(dir, 'questions'))) {
    const found = /^round-(\d+)\.md$/.exec(name);
    if (found?.[1] !== undefined) highest = Math.max(highest ?? 0, Number(found[1]));
  }
  return highest;
}

/** `StateStore` in `state.json` files, one in each story folder (FR-1105). */
export class MarkdownStateStore implements StateStore {
  private readonly env: Env;

  constructor(env: Env) {
    this.env = env;
  }

  private async fileOf(key: string): Promise<{ dir: string; file: string } | undefined> {
    const story = checkedStoryKey(this.env, key);
    const dir = await this.env.layout.locate(story);
    return dir === undefined ? undefined : { dir, file: join(dir, 'state.json') };
  }

  /** Reads and checks `state.json`. A broken file is a `permanent` error (AC-1105.1). */
  private async read(file: string, key: string): Promise<StoryRecord | undefined> {
    const text = await readRaw(file);
    if (text === undefined) return undefined;
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw permanent(this.env, `state.json of ${key} is not valid JSON: ${(error as Error).message}`, { file });
    }
    const record = this.env.ctx.records.parseStoryRecord(json);
    if (record instanceof Error) throw record;
    return record;
  }

  /** The record of a story. A sub-task has no record of its own, so its key gives `undefined`, as for any key without a record. */
  async load(key: string): Promise<StoryRecord | undefined> {
    if (checkedKey(this.env, key).part !== undefined) return undefined;
    const where = await this.fileOf(key);
    return where === undefined ? undefined : this.read(where.file, key);
  }

  /** Changes `state.json` under the lock of the story. The change gets the current record. Revision stays. */
  async update(key: string, change: (record: StoryRecord) => StoryRecord | undefined): Promise<void> {
    await this.env.locks.run(`state:${key}`, async () => {
      const where = await this.fileOf(key);
      const record = where === undefined ? undefined : await this.read(where.file, key);
      if (where === undefined || record === undefined) return;
      const changed = change(record);
      if (changed !== undefined) await writeText(this.env.ctx, where.file, `${JSON.stringify(changed, null, 2)}\n`);
    });
  }

  async save(record: StoryRecord): Promise<void> {
    const checked = this.env.ctx.records.parseStoryRecord(record);
    if (checked instanceof Error) throw checked;
    const story = checkedStoryKey(this.env, record.key);
    await this.env.locks.run(`state:${story}`, async () => {
      const dir = (await this.env.layout.locate(story)) ?? this.env.layout.storyDir(story);
      await mkdir(dir, { recursive: true });
      const file = join(dir, 'state.json');
      const existing = await this.read(file, story);
      const written: StoryRecord = { ...record, revision: record.revision + 1 };
      if (existing !== undefined) {
        // The tracker writes the hashes of the person files. An older copy in the engine must not undo that.
        written.handled = {
          ...record.handled,
          fileHashes: { ...record.handled.fileHashes, ...existing.handled.fileHashes },
          ...(existing.handled.fileMtimes === undefined && record.handled.fileMtimes === undefined
            ? {}
            : { fileMtimes: { ...record.handled.fileMtimes, ...existing.handled.fileMtimes } }),
        };
      }
      await writeText(this.env.ctx, file, `${JSON.stringify(written, null, 2)}\n`);
      record.revision = written.revision;
      await writeText(this.env.ctx, join(dir, 'status.md'), renderStatus(written, nowIso(this.env), nextAction(written, await latestRound(dir))));
    });
    await this.env.overview.refresh();
  }

  /** A story with a broken `state.json` is listed too, so the tick reports that it cannot read the story (AC-1105.36). */
  async listActive(): Promise<string[]> {
    const active: string[] = [];
    for (const name of await listNames(this.env.layout.stories)) {
      if (parseKey(name) === undefined) continue;
      try {
        const record = await this.load(name);
        if (record !== undefined && record.state !== 'DONE' && record.state !== 'CANCELLED') active.push(record.key);
      } catch (error) {
        this.env.ctx.logger.warn('Cannot read state.json', { story: name, error: String(error) });
        active.push(name);
      }
    }
    return active;
  }
}
