import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '@railhand/core-testkit';
import { parse } from 'yaml';
import type { E2eEnv } from './env.ts';
import { pullRequests } from './host.ts';
import { names, readRecord, readTextOrUndefined, storyDirOf, storyKeys } from './story.ts';

/** What a finished story looks like from the outside. A test compares it with `expected.yaml` of the scenario. */
export interface Snapshot {
  state: string;
  parts: string[];
  subtaskFiles: string[];
  /** The question round files (`questions/round-NN.md`) with their status. */
  rounds: { name: string; status: string }[];
  pullRequests: { number: number; branch: string; merged: boolean; state: string; draft: boolean; labels: string[] }[];
  threads: { pr: number; resolved: boolean; orchestratorReplies: number }[];
  /** The files on the default branch of the remote, sorted. */
  files: string[];
  /** True when `ATTENTION.md` says that nothing waits for a person. */
  attentionEmpty: boolean;
}

async function statusOf(file: string): Promise<string> {
  const text = (await readTextOrUndefined(file)) ?? '';
  return /^status:\s*(\S+)/m.exec(text)?.[1] ?? 'unknown';
}

/** Reads the story folder, the fake code host and the remote. The story must exist. */
export async function snapshotOf(env: E2eEnv, key?: string): Promise<Snapshot> {
  const storyKey = key ?? (await storyKeys(env))[0];
  if (storyKey === undefined) throw new Error('There is no story in the Markdown folder');
  const record = await readRecord(env, storyKey);
  const dir = storyDirOf(env, storyKey);
  const rounds = [];
  for (const name of (await names(join(dir, 'questions'))).filter((entry) => /^round-\d+\.md$/.test(entry))) {
    rounds.push({ name, status: await statusOf(join(dir, 'questions', name)) });
  }
  const files = (await runGit(['ls-tree', '-r', '--name-only', 'main'], { cwd: env.bare })).split('\n').filter((line) => line !== '').sort();
  const attention = (await readFile(join(env.mdDir, 'ATTENTION.md'), 'utf8').catch(() => '')) || '';
  return {
    state: record?.state ?? 'unknown',
    parts: (record?.parts ?? []).map((part) => part.state),
    subtaskFiles: (await names(join(dir, 'subtasks'))).filter((name) => name.endsWith('.md')),
    rounds,
    pullRequests: pullRequests(env).map(({ details }) => ({ number: details.number, branch: details.headBranch, merged: details.merged, state: details.state, draft: details.draft, labels: details.labels })),
    threads: pullRequests(env).flatMap((pr) => pr.threads.map((thread) => ({ pr: pr.details.number, resolved: thread.isResolved, orchestratorReplies: thread.comments.filter((comment) => comment.author === 'orchestrator').length }))),
    files,
    attentionEmpty: attention.includes('Nothing waits for you now'),
  };
}

/** The file `expected.yaml` of a scenario: a subset of the keys of `Snapshot`, and the extra keys of the test case. */
export async function readExpected(env: E2eEnv): Promise<Record<string, unknown>> {
  return parse(await readFile(join(env.scenarioDir, 'expected.yaml'), 'utf8')) as Record<string, unknown>;
}

/** The part of the snapshot that `expected` names, so that `assert.deepEqual` compares only those keys. */
export function pickKeys(snapshot: Snapshot, expected: Record<string, unknown>): Record<string, unknown> {
  const all = snapshot as unknown as Record<string, unknown>;
  return Object.fromEntries(Object.keys(expected).filter((name) => name in all).map((name) => [name, all[name]]));
}
