import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { FakeCodeHost, fixedClock, runGit, tempDir } from '@railhand/core-testkit';
import { RepositoryLocator } from '../../src/repos/locator.ts';

const CONFIG = { roots: [] as string[], pullDefaultBranch: true, catalog: {} as Record<string, string>, cacheMaxMb: 5000 };

test('TC-823 two repositories with the same name and different owners get different clone folders', async (t) => {
  const root = await tempDir(t);
  const repos = [
    { hostId: 'public', owner: 'team-a', name: 'lib' },
    { hostId: 'public', owner: 'team-b', name: 'lib' },
  ];
  const host = await FakeCodeHost.create({ dir: join(root, 'host'), hostId: 'public', repos });
  const workDir = join(root, 'work');
  const locator = new RepositoryLocator({ cloneRoot: join(workDir, 'checkouts'), mode: 'local', clock: fixedClock('2026-10-28T10:00:00Z'), hosts: [host], config: CONFIG });
  const first = await locator.locate('lib', { catalogRef: 'public:team-a/lib' });
  const second = await locator.locate('lib', { catalogRef: 'public:team-b/lib' });
  assert.ok(first !== undefined && second !== undefined);
  assert.notEqual(first.path, second.path);
  const origin = async (dir: string): Promise<string> => (await runGit(['remote', 'get-url', 'origin'], { cwd: dir })).trim();
  assert.equal(await origin(first.path), host.bareRepoPath(repos[0] as never));
  assert.equal(await origin(second.path), host.bareRepoPath(repos[1] as never));
});
