import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import { FileProfileService } from '../../src/engine/profile-service.ts';
import { describeProfile } from '../../src/knowledge/approval.ts';
import { approvalHash, readProfile } from '../../src/knowledge/profile.ts';
import { workPaths } from '../../src/work/layout.ts';
import { approveProfileIn } from './profile-helpers.ts';

const REPOSITORY = 'github:yourcompany/sample';
const folderOf = (repository: string): string => repository.split('/').at(-1) ?? repository;

function profileOf(extra: string): string {
  return `---\ncommands:\n  format: mvn -B spotless:apply\n${extra}---\n# Profile\n`;
}

function hashOf(text: string): string {
  const read = readProfile(text);
  assert.ok(read.ok);
  return approvalHash(read.profile);
}

test('autonomy and humanReviewAreas are part of the approval hash, the default values are not', () => {
  const plain = hashOf(profileOf(''));
  assert.equal(hashOf(profileOf('autonomy: full\n')), plain);
  assert.equal(hashOf(profileOf('humanReviewAreas: []\n')), plain);
  assert.notEqual(hashOf(profileOf('autonomy: build-only\n')), plain);
  assert.notEqual(hashOf(profileOf('humanReviewAreas: ["db/**"]\n')), plain);
  assert.notEqual(hashOf(profileOf('humanReviewAreas: ["db/**"]\n')), hashOf(profileOf('humanReviewAreas: ["infra/**"]\n')));
});

test('the approval question shows autonomy and human review areas', () => {
  const read = readProfile(profileOf('autonomy: build-only\nhumanReviewAreas: ["db/**", "infra/**"]\n'));
  assert.ok(read.ok);
  const lines = describeProfile(read.profile).join('\n');
  assert.match(lines, /autonomy: build-only/);
  assert.match(lines, /human review areas: db\/\*\*, infra\/\*\*/);
});

async function knowledgeDir(workDir: string): Promise<string> {
  const dir = join(workPaths(workDir).repoDir(folderOf(REPOSITORY)), 'knowledge');
  await mkdir(join(dir, 'history'), { recursive: true });
  return dir;
}

test('a changed autonomy in an unapproved profile.md is not used, the approved copy in history is', async (t) => {
  const workDir = await tempDir(t);
  const dir = await knowledgeDir(workDir);
  const service = new FileProfileService(workDir, folderOf);
  const approved = profileOf('autonomy: build-only\nhumanReviewAreas: ["db/**"]\n');
  await writeFile(join(dir, 'profile.md'), approved);
  await approveProfileIn(dir);
  assert.equal((await service.settings(REPOSITORY)).autonomy, 'build-only');
  await writeFile(join(dir, 'history', 'profile-2026-10-20T10-00-00Z.md'), approved);
  await writeFile(join(dir, 'profile.md'), profileOf('autonomy: full\n'));
  const settings = await service.settings(REPOSITORY);
  assert.equal(settings.autonomy, 'build-only');
  assert.deepEqual(settings.humanReviewAreas, ['db/**']);
});

test('with no approved copy, an unapproved profile.md gives the strictest autonomy and no settings of its own', async (t) => {
  const workDir = await tempDir(t);
  const dir = await knowledgeDir(workDir);
  const service = new FileProfileService(workDir, folderOf);
  await writeFile(join(dir, 'profile.md'), profileOf('autonomy: full\n'));
  const settings = await service.settings(REPOSITORY);
  assert.equal(settings.autonomy, 'unverified');
});
