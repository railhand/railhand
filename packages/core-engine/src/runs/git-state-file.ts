import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { errorMessage, OrchError } from '@railhand/core-api';
import { z } from 'zod';
import { atomicWrite } from '../platform/files.ts';
import { isWatchedPath } from './git-state.ts';
import type { Entry, GitState } from './git-state.ts';

/**
 * A saved `GitState` as a file outside the checkout, so it survives a crash of the engine (AC-606.10, D-141). An agent with a
 * shell runs as the same user and can write this file too, so the file is checked like each other input.
 */

const SavedEntry = z.strictObject({
  signature: z.string(),
  kind: z.enum(['file', 'link']),
  mode: z.int(),
  content: z.base64().optional(),
  target: z.string().optional(),
});

const SavedState = z.strictObject({
  schemaVersion: z.literal(1),
  checkout: z.string().refine((path) => isAbsolute(path)),
  entries: z.array(z.tuple([z.string().refine(isWatchedPath), SavedEntry])),
  marked: z.array(z.string()),
  // The name and the value are arguments of `git update-ref`, so neither can be read as an option.
  refs: z.array(z.tuple([z.string().startsWith('refs/'), z.string().regex(/^(?:ref: refs\/\S+|[0-9a-f]{40,64})$/)])),
});

function savedEntry({ content, ...entry }: Entry): z.infer<typeof SavedEntry> {
  return { ...entry, ...(content === undefined ? {} : { content: content.toString('base64') }) };
}

function entryOf({ content, target, ...entry }: z.infer<typeof SavedEntry>): Entry {
  return { ...entry, ...(target === undefined ? {} : { target }), ...(content === undefined ? {} : { content: Buffer.from(content, 'base64') }) };
}

/** Writes the state of the checkout. Only the user of the engine can read the file, because a git config can name internal hosts. */
export async function writeStateFile(file: string, checkout: string, state: GitState): Promise<void> {
  const saved: z.infer<typeof SavedState> = {
    schemaVersion: 1,
    checkout,
    entries: [...state.entries].map(([path, entry]) => [path, savedEntry(entry)]),
    marked: [...state.marked],
    refs: [...state.refs],
  };
  await atomicWrite(file, `${JSON.stringify(saved)}\n`, { mode: 0o600 });
}

/** Reads a saved state. A file that cannot be read or is not valid gives a `permanent` error. */
export async function readStateFile(file: string): Promise<{ checkout: string; state: GitState }> {
  try {
    const saved = SavedState.parse(JSON.parse(await readFile(file, 'utf8')));
    const entries = new Map(saved.entries.map(([path, entry]) => [path, entryOf(entry)]));
    return { checkout: saved.checkout, state: { gitDir: join(saved.checkout, '.git'), entries, marked: new Set(saved.marked), refs: new Map(saved.refs) } };
  } catch (error) {
    throw new OrchError('permanent', `The saved git state ${file} cannot be read: ${errorMessage(error)}. Check the git settings of the checkout, then delete the file and resume.`, { system: 'guard', cause: error });
  }
}
