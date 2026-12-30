import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { PartRecord, RepoRef, StoryRecord } from '@railhand/core-api';
import { buildSubTaskInput, runGit } from '@railhand/core-testkit';
import { buildPartRecord } from '../builders.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';

export const KEY = 'TASK-0001';
export const REPO: RepoRef = { hostId: 'github', owner: 'yourcompany', name: 'sample' };
export const BRANCH = 'ai/task-0001-01-add-endpoint';

/** A part record with the sub-task key and the branch of the tests. */
export function partOf(number: number, patch: Partial<PartRecord> = {}): PartRecord {
  const nn = String(number).padStart(2, '0');
  return buildPartRecord({ number, title: `[AI] ${nn} Add endpoint`, slug: 'add-endpoint', subTaskKey: `${KEY}-${nn}`, branch: BRANCH, state: 'CODING', ...patch });
}

/** The harness options that a story test may set. */
export interface StoryOptions {
  config?: Record<string, unknown>;
  trackerUrls?: Record<string, string>;
  checkoutsDir?: string;
  signalOf?: (unitId: string) => AbortSignal | undefined;
  knowledgeMode?: 'pinned' | 'current';
}

/** A harness with a code host and a story in the given state with the given parts. */
export async function setupStory(t: TestContext, state: StoryRecord['state'], parts: PartRecord[], options: StoryOptions = {}): Promise<Harness> {
  const h = await makeHarness(t, { codeHost: true, ...options });
  await h.start(featureStart());
  const record = await h.record(KEY);
  record.state = state;
  record.parts = parts;
  await h.state.save(record);
  for (const part of parts) {
    await mkdir(h.paths.subTaskDir(KEY, part.subTaskKey ?? ''), { recursive: true });
    await h.tracker.upsertSubTask(KEY, buildSubTaskInput(part.number, { title: part.title }));
  }
  h.tracker.calls.calls.length = 0;
  return h;
}

/** Writes a file in the checkout of a part. */
export async function writeInCheckout(h: Harness, subTaskKey: string, path: string, content: string): Promise<string> {
  const dir = h.paths.checkoutDir(subTaskKey);
  await mkdir(join(dir, path, '..'), { recursive: true });
  await writeFile(join(dir, path), content);
  return dir;
}

/** Commits a change on the default branch of the bare repository, as another developer does. */
export async function pushToDefault(h: Harness, path: string, content: string): Promise<void> {
  const host = h.codeHost;
  if (host === undefined) throw new Error('The harness has no code host');
  const dir = join(h.workDir, 'other-dev');
  await runGit(['clone', host.bareRepoPath(REPO), dir]);
  await mkdir(join(dir, path, '..'), { recursive: true });
  await writeFile(join(dir, path), content);
  await runGit(['add', '-A'], { cwd: dir });
  await runGit(['commit', '-m', 'other change'], { cwd: dir });
  await runGit(['push', 'origin', 'main'], { cwd: dir });
}
