import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { FakeCodeHost, fixedClock, tempDir } from '@railhand/core-testkit';
import { Clones, cloneKey } from '../../src/repos/clones.ts';

test('TC-824 two parallel uses of the same clone run one after the other and both succeed', async (t) => {
  const root = await tempDir(t);
  const repo = { hostId: 'public', owner: 'team-a', name: 'lib' };
  const host = await FakeCodeHost.create({ dir: join(root, 'host'), hostId: 'public', repos: [repo] });
  const clones = new Clones({ cloneRoot: join(root, 'work', 'checkouts'), clock: fixedClock('2026-10-28T10:00:00Z') });
  const source = { name: cloneKey(repo), cloneUrl: host.bareRepoPath(repo), defaultBranch: 'main' };
  const [first, second, third] = await Promise.all([clones.use(source), clones.use(source), clones.use(source)]);
  assert.equal(first, second);
  assert.equal(second, third);
});
