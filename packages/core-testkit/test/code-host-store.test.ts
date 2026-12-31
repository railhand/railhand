import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { describeCodeHostContract, emptyCodeHostState, FakeCodeHost, initBareRepo, tempDir } from '../src/index.ts';
import type { FakeCodeHostState, FakeCodeHostStore } from '../src/index.ts';

const REPO = { hostId: 'fake-github', owner: 'yourcompany', name: 'sample' };

/** A store that keeps the state as text, so nothing stays in memory between two calls. */
function textStore(): FakeCodeHostStore {
  let text = JSON.stringify(emptyCodeHostState());
  const read = (): FakeCodeHostState => JSON.parse(text) as FakeCodeHostState;
  return {
    read,
    update(change) {
      const state = read();
      const result = change(state);
      text = JSON.stringify(state);
      return result;
    },
  };
}

class StoredHost extends FakeCodeHost {
  constructor(store: FakeCodeHostStore, bare: string) {
    super({ store });
    this.useRepository(REPO, bare);
  }
}

async function bareRepo(): Promise<string> {
  const bare = join(await tempDir(), 'sample.git');
  await initBareRepo(bare, 'main');
  return bare;
}

describe('TC-909 a FakeCodeHost with its own store passes the CodeHost contract', () => {
  describeCodeHostContract('StoredHost', async () => new StoredHost(textStore(), await bareRepo()), { repo: REPO, head: 'ai/part-1', repositoryUrl: 'https://github.yourcompany.example/yourcompany/sample' });
});

test('TC-909 two FakeCodeHost instances with one store see the same pull requests, threads, checks and logs', async () => {
  const store = textStore();
  const bare = await bareRepo();
  const first = new StoredHost(store, bare);
  const pr = await first.openDraftPullRequest(REPO, { title: 'T', body: 'B', head: 'ai/part-1', base: 'main' });
  const thread = first.addThread(REPO, pr.number, { isResolved: false, isOutdated: false, authorType: 'Bot', comments: [] });
  first.setPullRequest(REPO, pr.number, { draft: false });
  first.setChecks('abc', [{ id: 'k1', name: 'build', status: 'completed', source: 'check-run' }]);
  first.setCheckLog('k1', 'one\ntwo');
  first.setSearchHits([{ repo: REPO, path: 'a.ts' }]);

  const second = new StoredHost(store, bare);
  await second.resolveThread(REPO, thread.id);
  assert.equal((await first.listReviewThreads(REPO, pr.number))[0]?.isResolved, true);
  assert.equal((await second.readPullRequest(REPO, pr.number)).draft, false);
  const [check] = await second.listChecks(REPO, 'abc');
  assert.ok(check);
  assert.equal(await second.readCheckLog(REPO, check, 1), 'two');
  assert.equal((await second.searchCode('a')).length, 1);
  assert.equal(second.addThread(REPO, pr.number, { isResolved: false, isOutdated: false, authorType: 'Bot', comments: [] }).id, 'thread-2');
});
