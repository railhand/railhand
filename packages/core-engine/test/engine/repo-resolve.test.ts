import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { FakeCodeHost, tempDir } from '@railhand/core-testkit';
import { repositoryResolver } from '../../src/engine/repo-resolve.ts';
import { RepoSources } from '../../src/engine/repo-sources.ts';
import { RepoNames } from '../../src/repos/names.ts';
import { featureStart, makeHarness } from '../actions/harness.ts';

const BASE = 'https://github.yourcompany.example';
const CATALOG = { api: 'github:yourcompany/api' };

async function resolver(t: Parameters<typeof tempDir>[0]): Promise<(value: string) => string> {
  const host = await FakeCodeHost.create({ dir: await tempDir(t), hostId: 'github', baseUrl: BASE });
  return repositoryResolver(CATALOG, [host]);
}

test('TC-835 a URL, host:owner/name and a catalog key all become host:owner/name', async (t) => {
  const resolve = await resolver(t);
  assert.equal(resolve(`${BASE}/yourcompany/api`), 'github:yourcompany/api');
  assert.equal(resolve(`${BASE}/yourcompany/api.git`), 'github:yourcompany/api');
  assert.equal(resolve(`${BASE}/yourcompany/api/`), 'github:yourcompany/api');
  assert.equal(resolve(`  ${BASE}/yourcompany/api \n`), 'github:yourcompany/api');
  assert.equal(resolve('github:yourcompany/api'), 'github:yourcompany/api');
  assert.equal(resolve('api'), 'github:yourcompany/api');
});

test('TC-835 a value that fits no form stays as it is', async (t) => {
  const resolve = await resolver(t);
  assert.equal(resolve('https://other.example/yourcompany/api'), 'https://other.example/yourcompany/api');
  assert.equal(resolve('unknown-key'), 'unknown-key');
  assert.equal(resolve('constructor'), 'constructor');
  assert.equal(resolve('api (https://github.yourcompany.example/yourcompany/api)'), 'api (https://github.yourcompany.example/yourcompany/api)');
});

test('TC-835 the code hosts are tried in list order', async (t) => {
  const dir = await tempDir(t);
  const first = await FakeCodeHost.create({ dir: join(dir, 'a'), hostId: 'one', baseUrl: BASE });
  const second = await FakeCodeHost.create({ dir: join(dir, 'b'), hostId: 'two', baseUrl: BASE });
  assert.equal(repositoryResolver({}, [first, second])(`${BASE}/o/r`), 'one:o/r');
});

test('TC-835 an accepted start saves the repository as host:owner/name', async (t) => {
  const h = await makeHarness(t, { codeHost: true, catalog: CATALOG });
  const urls = [
    ['TASK-0001', 'https://github.yourcompany.example/yourcompany/sample.git'],
    ['TASK-0002', 'github:yourcompany/sample'],
    ['TASK-0003', 'api'],
    ['TASK-0004', 'https://other.example/yourcompany/api'],
  ] as const;
  for (const [key, repository] of urls) await h.start(featureStart({ key, ref: `inbox/${key}.md`, repository }));
  assert.deepEqual(
    await Promise.all(urls.map(async ([key]) => (await h.record(key)).repository)),
    ['github:yourcompany/sample', 'github:yourcompany/sample', 'github:yourcompany/api', 'https://other.example/yourcompany/api'],
  );
});

test('TC-835 the knowledge step names the value and the three forms when no form fits', async (t) => {
  const root = await tempDir(t);
  const host = await FakeCodeHost.create({ dir: join(root, 'remote'), hostId: 'github' });
  const sources = new RepoSources({ codeHost: (id) => (id === 'github' ? host : undefined), names: new RepoNames(join(root, 'work')) });
  await assert.rejects(
    () => sources.knowledgeRepo('https://other.example/yourcompany/api'),
    (error: unknown) => error instanceof Error && error.message.includes('https://other.example/yourcompany/api') && error.message.includes('host id>:<owner>/<name>') && error.message.includes('repositories.catalog'),
  );
});
