import { createHash } from 'node:crypto';
import { lstat, readFile, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import { safeGit } from '../platform/safe-git.ts';

/** A map from a path with changes (staged, unstaged or untracked) to a hash of its content. */
export type Snapshot = Map<string, string>;

/** A link is hashed by its target text, a special file (FIFO, socket, device) by a fixed word. Neither is opened (D-37). */
export async function contentHash(checkout: string, path: string): Promise<string> {
  const full = join(checkout, path);
  const info = await lstat(full).catch(() => undefined);
  if (info === undefined) return 'deleted';
  if (info.isSymbolicLink()) return `link:${await readlink(full)}`;
  if (!info.isFile()) return 'special';
  return createHash('sha256').update(await readFile(full)).digest('hex');
}

/** Takes the paths that differ from `HEAD` with a hash of each, so a later snapshot can tell what a command changed (AC-403.2). */
export async function snapshotChanges(checkout: string): Promise<Snapshot> {
  const out = await safeGit(['status', '--porcelain', '-z', '--untracked-files=all'], { cwd: checkout });
  const tokens = out.split('\0');
  const paths: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    if (token.length < 4) continue;
    paths.push(token.slice(3));
    if (token.startsWith('R') || token.startsWith('C') || token.charAt(1) === 'R' || token.charAt(1) === 'C') index += 1;
  }
  const snapshot: Snapshot = new Map();
  for (const path of paths) snapshot.set(path, await contentHash(checkout, path));
  return snapshot;
}

/** The paths that are new or have another hash in `after`, and the paths that left the list. Sorted. */
export function changedBetween(before: Snapshot, after: Snapshot): string[] {
  const changed = new Set<string>();
  for (const [path, hash] of after) if (before.get(path) !== hash) changed.add(path);
  for (const path of before.keys()) if (!after.has(path)) changed.add(path);
  return [...changed].sort();
}
