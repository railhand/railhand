import { join } from 'node:path';
import { listNames, statOrUndefined } from './files.ts';

const KEY = /^([A-Za-z][A-Za-z0-9]*-\d{4,})(?:-(\d{2,}))?$/;

/** A story key and, for a sub-task key, the part number. */
export interface ParsedKey {
  story: string;
  part?: number;
}

/** Reads `TASK-0001` or `TASK-0001-02`. Returns undefined for any other text (so a key never holds a path). */
export function parseKey(key: string): ParsedKey | undefined {
  const match = KEY.exec(key);
  if (match?.[1] === undefined) return undefined;
  return match[2] === undefined ? { story: match[1] } : { story: match[1], part: Number(match[2]) };
}

/** The key of a sub-task: `<story key>-NN`. */
export function subTaskKey(storyKey: string, part: number): string {
  return `${storyKey}-${String(part).padStart(2, '0')}`;
}

/** The names of the folders and files of the Markdown folder (spec section 1). */
export class Layout {
  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  get inbox(): string {
    return join(this.root, 'inbox');
  }
  get stories(): string {
    return join(this.root, 'stories');
  }
  get archive(): string {
    return join(this.root, 'archive');
  }
  get templates(): string {
    return join(this.root, 'templates');
  }
  get readme(): string {
    return join(this.root, 'README.md');
  }
  get board(): string {
    return join(this.root, 'BOARD.md');
  }
  get attention(): string {
    return join(this.root, 'ATTENTION.md');
  }

  /** The folder of an active story. It may not exist. */
  storyDir(key: string): string {
    return join(this.stories, key);
  }

  /** The folder of a story, active or archived. Undefined when the story is unknown. */
  async locate(key: string): Promise<string | undefined> {
    for (const base of [this.stories, this.archive]) {
      const dir = join(base, key);
      if ((await statOrUndefined(dir))?.isDirectory() === true) return dir;
    }
    return undefined;
  }

  /** The path of a file below a root-relative path, with `/` as separator in `rel`. */
  rel(path: string): string {
    return path.slice(this.root.length + 1).split('\\').join('/');
  }

  /**
   * The next free story key: one more than the highest key in `stories/` and `archive/` (AC-1102.1).
   * The letter case of the prefix does not count, because `TASK-0001` and `task-0001` are one folder on macOS and Windows.
   */
  async nextNumber(prefix: string): Promise<number> {
    const pattern = new RegExp(`^${prefix}-(\\d+)$`, 'i');
    let highest = 0;
    for (const base of [this.stories, this.archive]) {
      for (const name of await listNames(base)) {
        const found = pattern.exec(name);
        if (found?.[1] !== undefined) highest = Math.max(highest, Number(found[1]));
      }
    }
    return highest + 1;
  }
}

/** Formats a story key, for example `TASK-0010`. */
export function formatKey(prefix: string, number: number): string {
  return `${prefix}-${String(number).padStart(4, '0')}`;
}
