import type { ModuleContext } from '@railhand/core-api';
import { z } from 'zod';
import { readRaw, writeText } from './files.ts';

/** The version of the saved file. A newer version stops the start (D-20). */
const SCHEMA_VERSION = 1;

const ItemSchema = z.object({
  storyKey: z.string().optional(),
  /** The number of the part of the story. Left out for an item about the whole story. */
  part: z.number().optional(),
  kind: z.string(),
  title: z.string(),
  action: z.string(),
  where: z.string(),
  report: z.string().optional(),
  /** UTC time. */
  created: z.string(),
  /** A refresh saw the story or a part in the state of the item (AC-1108.2). */
  confirmed: z.boolean().optional(),
});

const ProblemSchema = z.object({
  /** Path relative to the Markdown folder. */
  path: z.string(),
  reason: z.string(),
});

const SavedSchema = z.object({ schemaVersion: z.literal(SCHEMA_VERSION), items: z.array(ItemSchema), problems: z.array(ProblemSchema) });

/** One notification that waits for a person. */
export type AttentionItem = z.infer<typeof ItemSchema>;

/** A person file that the module cannot use (AC-1102.3, AC-1107.3). */
export type FileProblem = z.infer<typeof ProblemSchema>;

/**
 * Keeps the notifications and the file problems between runs in the private data folder.
 * ATTENTION.md is written from these and from the story states (AC-1108).
 */
export class AttentionStore {
  items: AttentionItem[] = [];
  problems: FileProblem[] = [];
  private loaded = false;
  private dirty = false;
  private readonly file: string;
  private readonly ctx: ModuleContext;

  constructor(file: string, ctx: ModuleContext) {
    this.file = file;
    this.ctx = ctx;
  }

  /**
   * Reads the saved file once. A missing file, a broken file or a file with wrong items gives an empty store.
   * A file of a newer version stops with a `permanent` error.
   */
  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    const text = await readRaw(this.file);
    if (text === undefined) return;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return;
    }
    const version = (value as { schemaVersion?: unknown } | null)?.schemaVersion;
    if (typeof version === 'number' && version > SCHEMA_VERSION) {
      throw this.ctx.error('permanent', `${this.file} has schemaVersion ${String(version)}, but this railhand reads ${String(SCHEMA_VERSION)}. Update railhand.`);
    }
    const saved = SavedSchema.safeParse(value);
    if (saved.success) {
      this.items = saved.data.items;
      this.problems = saved.data.problems;
    }
  }

  /** Adds an item. A new item for the same story, part and kind replaces the old one. */
  addItem(item: AttentionItem): void {
    const same = (other: AttentionItem): boolean =>
      other.kind === item.kind && other.storyKey === item.storyKey && other.part === item.part && (item.storyKey !== undefined || other.title === item.title);
    this.items = [...this.items.filter((other) => !same(other)), item];
    this.dirty = true;
  }

  /** Marks the items for which `isCurrent` is true as `confirmed`. */
  confirmItems(isCurrent: (item: AttentionItem) => boolean): void {
    for (const item of this.items) {
      if (item.confirmed !== true && isCurrent(item)) {
        item.confirmed = true;
        this.dirty = true;
      }
    }
  }

  /** Removes items for which `isDone` is true. */
  dropItems(isDone: (item: AttentionItem) => boolean): void {
    const kept = this.items.filter((item) => !isDone(item));
    if (kept.length !== this.items.length) {
      this.items = kept;
      this.dirty = true;
    }
  }

  /** Records a problem. Returns true when it is new or its reason changed. */
  report(path: string, reason: string): boolean {
    const known = this.problems.find((problem) => problem.path === path);
    if (known?.reason === reason) return false;
    this.problems = [...this.problems.filter((problem) => problem.path !== path), { path, reason }];
    this.dirty = true;
    return true;
  }

  /** Removes the problem of one file, or all problems whose path starts with the prefix. */
  resolve(path: string, prefix = false): void {
    const kept = this.problems.filter((problem) => (prefix ? !problem.path.startsWith(path) : problem.path !== path));
    if (kept.length !== this.problems.length) {
      this.problems = kept;
      this.dirty = true;
    }
  }

  /** Writes the file when something changed. */
  async save(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    const saved: z.infer<typeof SavedSchema> = { schemaVersion: SCHEMA_VERSION, items: this.items, problems: this.problems };
    await writeText(this.ctx, this.file, `${JSON.stringify(saved, null, 2)}\n`);
  }
}
