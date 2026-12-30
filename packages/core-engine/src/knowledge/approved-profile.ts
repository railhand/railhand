import { OrchError } from '@railhand/core-api';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readOptional } from '../platform/files.ts';
import { readApprovals } from './approval.ts';
import { approvalHash, readProfile } from './profile.ts';
import type { Profile } from './profile.ts';

/** The profile whose commands the owner approved. `text` is the whole `profile.md` of that version. */
export interface ApprovedProfile {
  text: string;
  profile: Profile;
  hash: string;
  /** `history` when the current `profile.md` changed after the approval and the approved copy is used. */
  source: 'current' | 'history';
}

/** The result of `readApprovedProfile`. `current` is the text of `profile.md` now, for the message and the settings. */
export type ApprovedProfileResult = { ok: true; value: ApprovedProfile } | { ok: false; reason: string; current?: string };

/**
 * True when nothing in the profile runs or reaches a run: no command, no tool and no `env`. An `env` entry such as `NODE_OPTIONS`
 * can run code, so it needs an approval too (D-38). Such a profile needs no approval while nothing was approved yet.
 */
function runsNothing(profile: Profile): boolean {
  const noCommand = Object.values(profile.commands).every((value) => (typeof value === 'string' ? value.trim() === '' : value.length === 0));
  return noCommand && profile.tools.length === 0 && Object.keys(profile.env).length === 0;
}

async function historyCopies(dir: string): Promise<string[]> {
  const names = await readdir(join(dir, 'history')).catch(() => [] as string[]);
  return names.filter((name) => /^profile-\d{4}-.*\.md$/.test(name)).sort().reverse();
}

/**
 * The ONE place that decides which profile commands may run (D-27, AC-512.2). A command may run only when the hash of
 * `commands`, `env` and `tools` of the profile equals the hash in `approvals.json`. When `profile.md` changed after the
 * approval (a refresh), the newest copy in `history/` with the approved hash is used, so a running story keeps its commands.
 * This is also true when the changed profile has no command at all.
 * A missing `profile.md` gives no result. A profile that runs nothing, when nothing was approved yet, gives a result without commands. Gates, profile checks and every
 * other caller that runs a profile command must read the profile through this function.
 */
export async function readApprovedProfile(dir: string): Promise<ApprovedProfileResult> {
  const current = await readOptional(join(dir, 'profile.md'));
  if (current === undefined) return { ok: false, reason: 'profile.md is missing' };
  const read = readProfile(current);
  if (!read.ok) return { ok: false, reason: read.reason, current };
  const approved = (await readApprovals(dir)).approved?.hash;
  const hash = approvalHash(read.profile);
  if (approved === hash || (approved === undefined && runsNothing(read.profile))) return { ok: true, value: { text: current, profile: read.profile, hash, source: 'current' } };
  if (approved !== undefined) {
    for (const name of await historyCopies(dir)) {
      const text = await readOptional(join(dir, 'history', name));
      const old = text === undefined ? undefined : readProfile(text);
      if (text !== undefined && old?.ok === true && approvalHash(old.profile) === approved) return { ok: true, value: { text, profile: old.profile, hash: approved, source: 'history' } };
    }
  }
  return { ok: false, reason: 'The commands of profile.md are not approved', current };
}

/** Throws when the hash of `profile` is not the approved one. A last guard before a profile command starts. */
export async function assertApproved(dir: string, profile: Profile): Promise<void> {
  const approved = (await readApprovals(dir)).approved?.hash;
  if (approved !== approvalHash(profile)) throw new OrchError('permanent', 'The commands of profile.md are not approved, so no command runs', { system: 'engine' });
}
