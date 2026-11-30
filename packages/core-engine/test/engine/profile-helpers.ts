import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeApprovals } from '../../src/knowledge/approval.ts';
import { approvalHash, readProfile } from '../../src/knowledge/profile.ts';

/**
 * Approves the commands of the `profile.md` that is in a knowledge folder, as the owner does with the approval question (D-27).
 * Gate tests that write a `profile.md` call this, because the gates run only approved commands.
 */
export async function approveProfileIn(knowledgeDir: string): Promise<void> {
  const read = readProfile(await readFile(join(knowledgeDir, 'profile.md'), 'utf8'));
  if (!read.ok) throw new Error(read.reason);
  await writeApprovals(knowledgeDir, { schemaVersion: 1, round: 1, approved: { hash: approvalHash(read.profile), user: 'jdoe', time: '2026-10-28T10:00:00Z' } });
}
