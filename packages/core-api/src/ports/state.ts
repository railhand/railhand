import type { StoryRecord } from '../records.ts';

/** Saves the state of each story. Each tracker setup has one. */
export interface StateStore {
  load(key: string): Promise<StoryRecord | undefined>;
  /** Writes atomically and increases `record.revision`. */
  save(record: StoryRecord): Promise<void>;
  /** The keys of the stories that are not `DONE` or `CANCELLED`, also of a story whose state cannot be read (`load` fails). */
  listActive(): Promise<string[]>;
}

/** One part document of a story spec. The file name is `NN-<slug>.md`. */
export interface SpecFilePart {
  number: number;
  title: string;
  slug: string;
  /** The Markdown of the part. */
  content: string;
}

/** The documents of a story spec. */
export interface SpecFiles {
  /** The Markdown of the root document. */
  index: string;
  parts: SpecFilePart[];
  /** The Markdown of the clarifications log (`decisions.md`). */
  clarifications?: string;
}

/** Where a published spec can be read. Each value is a URL or a file path. */
export interface SpecLinks {
  root: string;
  parts: { number: number; link: string }[];
  clarifications?: string;
}

/** The decision of a person on a spec. */
export const SPEC_DECISIONS = ['pending', 'approved', 'changes-requested'] as const;
export type SpecDecision = (typeof SPEC_DECISIONS)[number];

/** One comment on a spec. */
export interface SpecComment {
  id: string;
  /** The spec file that the comment is about, for example `01-api.md`. Empty for a comment on the whole spec. */
  file?: string;
  author?: string;
  /** The text as Markdown. */
  text: string;
  /** UTC time. */
  created?: string;
}

/** The review state of a spec. */
export interface SpecReview {
  decision: SpecDecision;
  comments: SpecComment[];
}

/** Publishes the story spec and reads the review of a person. */
export interface DocsStore {
  publishSpec(key: string, spec: SpecFiles): Promise<SpecLinks>;
  readReview(key: string): Promise<SpecReview>;
  startNewReview(key: string): Promise<void>;
}
