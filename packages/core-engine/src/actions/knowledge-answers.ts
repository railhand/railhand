import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { RoundAnswers } from '@railhand/core-api';
import { atomicWrite } from '../platform/files.ts';
import type { Action } from '../workflow/actions.ts';
import { jsonObject, readJsonFile } from './json-file.ts';

const FILE = 'knowledge-answers.json';
const ANSWERS = jsonObject<RoundAnswers>().refine((value) => typeof value.round === 'number' && Array.isArray(value.answers));

/**
 * Keeps the answers to a profile approval round in the story folder until the knowledge step has used them (NFR-04).
 * The state rule returns the knowledge step and the return to `ANALYZING` together. The tick runs the state change at once, and the
 * knowledge step later in the background. Without this file a kill between the two would lose the answer, and the story would ask
 * the approval question a second time.
 */
export async function keepKnowledgeAnswers(storyDir: string, actions: readonly Action[]): Promise<void> {
  for (const action of actions) {
    if (action.kind === 'prepare-knowledge' && action.answers !== undefined) {
      await atomicWrite(join(storyDir, FILE), `${JSON.stringify(action.answers, null, 2)}\n`);
    }
  }
}

/** The kept answers, or `undefined` when there are none. A file that is not valid is ignored. */
export async function readKnowledgeAnswers(storyDir: string): Promise<RoundAnswers | undefined> {
  return readJsonFile(join(storyDir, FILE), ANSWERS).catch(() => undefined);
}

/** Removes the kept answers after the knowledge step used them. */
export async function dropKnowledgeAnswers(storyDir: string): Promise<void> {
  await rm(join(storyDir, FILE), { force: true });
}
