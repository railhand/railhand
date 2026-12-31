import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { describeCodeHostContract, initBareRepo } from '@railhand/core-testkit';
import { FileCodeHost } from '../plugins/fake-github/src/host.ts';
import { updateState } from '../plugins/fake-github/src/state.ts';

const REPO = { hostId: 'fake-github', owner: 'yourcompany', name: 'node-mini' };
const folders: string[] = [];

after(async () => {
  for (const folder of folders) await rm(folder, { recursive: true, force: true });
});

async function fileCodeHost(stateFile?: string): Promise<FileCodeHost> {
  const dir = await mkdtemp(join(tmpdir(), 'railhand-fake-gh-contract-'));
  folders.push(dir);
  const bare = join(dir, 'node-mini.git');
  await initBareRepo(bare, 'main');
  return new FileCodeHost({ hostId: REPO.hostId, stateFile: stateFile ?? join(dir, 'state.json'), remotes: { 'yourcompany/node-mini': bare } });
}

// The fake code host of the e2e tests must behave as `FakeCodeHost` of core-testkit, so it passes the same contract.
describe('TC-910 fake-github passes the CodeHost contract', () => {
  describeCodeHostContract('FileCodeHost', () => fileCodeHost(), { repo: REPO, head: 'ai/part-1', repositoryUrl: 'https://github.yourcompany.example/yourcompany/node-mini' });
});

test('TC-910 fake-github compares review times as times, and a person can change its state file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'railhand-fake-gh-state-'));
  folders.push(dir);
  const stateFile = join(dir, 'state.json');
  const host = await fileCodeHost(stateFile);
  await host.openDraftPullRequest(REPO, { title: 'T', body: 'B', head: 'ai/part-1', base: 'main' });
  updateState(stateFile, (state) => {
    // As texts, `12:00:00Z` sorts after `12:00:00.500Z`, but it is the earlier time.
    state.repos['yourcompany/node-mini']?.['1']?.botReviews.push({ id: 'whole', author: 'bot', submittedAt: '2026-10-28T12:00:00Z', state: 'COMMENTED', body: '' });
  });
  assert.equal(await host.latestBotReview(REPO, 1, '2026-10-28T12:00:00.500Z'), undefined);
  assert.equal((await host.latestBotReview(REPO, 1, '2026-10-28T11:00:00Z'))?.id, 'whole');
});
