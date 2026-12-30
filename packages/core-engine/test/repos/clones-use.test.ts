import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stat, writeFile } from 'node:fs/promises';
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

test('TC-824 a lock file that a stopped process left does not break a clone for ever', async (t) => {
  const root = await tempDir(t);
  const repo = { hostId: 'public', owner: 'team-a', name: 'lib' };
  const host = await FakeCodeHost.create({ dir: join(root, 'host'), hostId: 'public', repos: [repo] });
  const warnings: string[] = [];
  const logger = { debug: () => undefined, info: () => undefined, warn: (message: string) => void warnings.push(message), error: () => undefined };
  const clones = new Clones({ cloneRoot: join(root, 'work', 'checkouts'), clock: fixedClock('2026-10-28T10:00:00Z'), logger });
  const source = { name: cloneKey(repo), cloneUrl: host.bareRepoPath(repo), defaultBranch: 'main' };
  const dir = await clones.use(source);
  for (const lock of ['index.lock', 'shallow.lock']) {
    await writeFile(join(dir, '.git', lock), '');
    assert.equal(await clones.use(source), dir, lock);
    await assert.rejects(stat(join(dir, '.git', lock)), lock);
    assert.equal((await stat(join(dir, 'README.md'))).isFile(), true, lock);
  }
  assert.equal(warnings.length, 2);
  await assert.rejects(clones.use({ ...source, cloneUrl: join(root, 'no-such-repo'), defaultBranch: 'no-such-branch' }));
});
