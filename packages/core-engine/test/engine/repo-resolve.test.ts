import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CodeHost } from '@railhand/core-api';
import { FakeCodeHost, tempDir } from '@railhand/core-testkit';
import { repositoryNormalizer, repositoryResolver } from '../../src/engine/repo-resolve.ts';
import { RepoSources } from '../../src/engine/repo-sources.ts';
import { RepoNames } from '../../src/repos/names.ts';
import { featureStart, makeHarness } from '../actions/harness.ts';

const BASE = 'https://github.yourcompany.example';
const CATALOG = { api: 'github:yourcompany/api' };

async function resolver(t: Parameters<typeof tempDir>[0]): Promise<(value: string) => string> {
  const host = await FakeCodeHost.create({ dir: await tempDir(t), hostId: 'github', baseUrl: BASE });
  return repositoryResolver(CATALOG, [host]);
}

async function normalizer(t: Parameters<typeof tempDir>[0], catalog: Record<string, string>): Promise<(value: string) => string | undefined> {
  const host = await FakeCodeHost.create({ dir: await tempDir(t), hostId: 'public', baseUrl: 'https://github.com' });
  return repositoryNormalizer(catalog, [host]);
}

test('TC-2315 canonical, catalog key, URL and an unambiguous short form give the same repository', async (t) => {
  const normalize = await normalizer(t, { railhand: 'public:railhand/railhand' });
  assert.equal(normalize('public:railhand/railhand'), 'public:railhand/railhand');
  assert.equal(normalize('railhand'), 'public:railhand/railhand');
  assert.equal(normalize('https://github.com/railhand/railhand'), 'public:railhand/railhand');
  assert.equal(normalize('railhand/railhand'), 'public:railhand/railhand');
  assert.equal(normalize('  railhand/railhand\n'), 'public:railhand/railhand');
});

test('TC-2315 an unknown, ambiguous or invalid repository is not recognized', async (t) => {
  const normalize = await normalizer(t, {
    railhand: 'public:railhand/railhand',
    other: 'another:railhand/railhand',
    broken: 'not-a-repository',
  });
  assert.equal(normalize('railhand/railhand'), undefined);
  assert.equal(normalize('unknown/name'), undefined);
  assert.equal(normalize('broken'), undefined);
  assert.equal(normalize('https://other.example/railhand/railhand'), undefined);
  assert.equal(normalize('github:../x'), undefined);
  assert.equal(normalize(''), undefined);
  assert.equal(repositoryNormalizer({}, [])('railhand/railhand'), undefined);
  assert.equal(repositoryNormalizer({ one: 'public:railhand/railhand', two: 'public:railhand/railhand' }, [])('railhand/railhand'), undefined);
});

test('TC-2315 the start keeps text that no form fits and an invalid catalog value does not resolve', async (t) => {
  const host = await FakeCodeHost.create({ dir: await tempDir(t), hostId: 'public', baseUrl: 'https://github.com' });
  const invalid = { railhand: 'not-a-repository' };
  const normalize = repositoryNormalizer(invalid, [host]);
  const resolve = repositoryResolver(invalid, [host]);
  assert.equal(normalize('railhand'), undefined);
  assert.equal(resolve('railhand'), 'railhand');
  assert.equal(resolve('railhand/railhand'), 'railhand/railhand');
  assert.equal(resolve('github:yourcompany/api'), 'github:yourcompany/api');
  assert.equal(repositoryResolver({ railhand: 'public:railhand/railhand' }, [host])('railhand/railhand'), 'public:railhand/railhand');
});

test('TC-2315 the short form uses only the catalog and never a code host parser', () => {
  const host = { parseRepositoryUrl: () => ({ hostId: 'public', owner: 'railhand', name: 'railhand' }) } as unknown as CodeHost;
  assert.equal(repositoryNormalizer({}, [host])('railhand/railhand'), undefined);
  assert.equal(repositoryNormalizer({ other: 'public:other/railhand' }, [host])('railhand/railhand'), undefined);
});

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
  const sources = new RepoSources({ codeHost: (id) => (id === 'github' ? host : undefined), names: new RepoNames(join(root, 'work'), join(root, 'work', 'checkouts')) });
  await assert.rejects(
    () => sources.knowledgeRepo('https://other.example/yourcompany/api'),
    (error: unknown) => error instanceof Error && error.message.includes('https://other.example/yourcompany/api') && error.message.includes('host id>:<owner>/<name>') && error.message.includes('repositories.catalog'),
  );
});

test('TC-2315 host:owner/name is accepted only with a configured code host ID and safe owner and name characters', async (t) => {
  const normalize = await normalizer(t, { bad: 'githb:yourcompany/app', odd: 'public:your company/app' });
  assert.equal(normalize('public:your-company/app_1.x'), 'public:your-company/app_1.x');
  for (const value of ['git@github.com:yourcompany/app.git', 'githb:yourcompany/app', 'Public:yourcompany/app', 'public:yourcompany/app?x=1', 'public:yourcompany/app#main', 'public:yourcompany/..', 'bad', 'odd']) {
    assert.equal(normalize(value), undefined, value);
  }
});
