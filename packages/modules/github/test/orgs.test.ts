import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { CodeHost, RepoRef } from '@railhand/core-api';
import { blockExternalFetch, fixedClock, startFakeHttp, testModuleContext, type FakeHttpRoute, type FakeHttpServer } from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { APP_ID, APP_ID_ENV, expiresIn, KEY_ENV, makeKeys, START } from './app-rig.ts';
import { API, TOKEN, TOKEN_ENV } from './helpers.ts';

/** What one `codeHosts[]` entry of a test differs in. Every entry points to the same fake server, so to one web host. */
interface Entry {
  id: string;
  orgs: string[];
  app?: boolean;
}

interface Rig {
  hosts: CodeHost[];
  server: FakeHttpServer;
}

async function makeHosts(t: TestContext, entries: Entry[], routes: FakeHttpRoute[] = []): Promise<Rig> {
  t.after(blockExternalFetch());
  const server = await startFakeHttp(routes, t);
  const secrets = { [TOKEN_ENV]: TOKEN, [APP_ID_ENV]: APP_ID, [KEY_ENV]: makeKeys().pem };
  const ctx = await testModuleContext({ moduleId: 'github', secrets, clock: fixedClock(START) });
  const instance = await provider.create(
    {
      codeHosts: entries.map((entry) => ({
        id: entry.id,
        type: 'github',
        apiUrl: `${server.url}${API}`,
        orgs: entry.orgs,
        botReviewer: 'none' as const,
        reviewers: [],
        reviewerTeams: [],
        auth: entry.app === true ? { appIdEnv: APP_ID_ENV, privateKeyEnv: KEY_ENV } : { tokenEnv: TOKEN_ENV },
      })),
    },
    ctx,
  );
  const hosts = instance.adapters.flatMap((adapter) => (adapter.port === 'CodeHost' ? [adapter.adapter] : []));
  return { hosts, server };
}

/** The repository that the first entry in list order reads from a URL, as the engine picks a host (AC-814.2). */
function firstRead(hosts: CodeHost[], url: string): RepoRef | undefined {
  for (const host of hosts) {
    const repo = host.parseRepositoryUrl(url);
    if (repo !== undefined) return repo;
  }
  return undefined;
}

test('TC-1223 an entry with orgs reads only the URLs of these owners, without regard to case', async (t) => {
  const { hosts, server } = await makeHosts(t, [{ id: 'corp', orgs: ['yourcompany', 'YourCompany-Labs'] }]);
  const [host] = hosts;
  assert.ok(host);
  for (const owner of ['yourcompany', 'YourCompany', 'yourcompany-labs']) {
    const repo = { hostId: 'corp', owner, name: 'lib' };
    assert.deepEqual(host.parseRepositoryUrl(`${server.url}/${owner}/lib.git`), repo, owner);
    assert.deepEqual(host.parsePullRequestUrl(`${server.url}/${owner}/lib/pull/7`), { repo, number: 7 }, owner);
  }
  // A longer and a shorter name are other owners.
  for (const owner of ['otherorg', 'yourcompany-oss', 'company']) {
    assert.equal(host.parseRepositoryUrl(`${server.url}/${owner}/lib`), undefined, owner);
    assert.equal(host.parsePullRequestUrl(`${server.url}/${owner}/lib/pull/7`), undefined, owner);
  }
});

test('TC-1224 an entry without orgs reads the URLs of every owner', async (t) => {
  const { hosts, server } = await makeHosts(t, [{ id: 'public', orgs: [] }]);
  const [host] = hosts;
  assert.ok(host);
  for (const owner of ['yourcompany', 'otherorg', 'jdoe']) {
    const repo = { hostId: 'public', owner, name: 'lib' };
    assert.deepEqual(host.parseRepositoryUrl(`${server.url}/${owner}/lib`), repo, owner);
    assert.deepEqual(host.parsePullRequestUrl(`${server.url}/${owner}/lib/pull/7`), { repo, number: 7 }, owner);
  }
});

test('TC-1225 with several entries of one web host each URL goes to the entry of its owner', async (t) => {
  const { hosts, server } = await makeHosts(t, [
    { id: 'first', orgs: ['yourcompany'] },
    { id: 'second', orgs: ['yourcompany-oss'] },
    { id: 'rest', orgs: [] },
  ]);
  const expected = { yourcompany: 'first', 'yourcompany-oss': 'second', otherorg: 'rest' };
  for (const [owner, hostId] of Object.entries(expected)) {
    assert.equal(firstRead(hosts, `${server.url}/${owner}/lib`)?.hostId, hostId, owner);
    const pulls = hosts.flatMap((host) => host.parsePullRequestUrl(`${server.url}/${owner}/lib/pull/7`) ?? []);
    assert.equal(pulls[0]?.repo.hostId, hostId, owner);
  }
});

/** The routes of the installation of one organization, whose token names the organization. */
function installationRoutes(org: string, id: number): FakeHttpRoute[] {
  return [
    { method: 'GET', path: `${API}/orgs/${org}/installation`, json: { id } },
    { method: 'POST', path: `${API}/app/installations/${String(id)}/access_tokens`, status: 201, json: { token: `ghs_${org}`, expires_at: expiresIn(60) } },
  ];
}

/** The token inside the git header of `gitAuthEnv`. */
function tokenOf(env: Record<string, string>): string {
  const basic = (env.GIT_CONFIG_VALUE_0 ?? '').replace('AUTHORIZATION: basic ', '');
  return Buffer.from(basic, 'base64').toString('utf8').replace('x-access-token:', '');
}

test('TC-1226 one App entry uses one installation, so each organization gets its token from its own entry', async (t) => {
  const routes = [...installationRoutes('yourcompany', 1), ...installationRoutes('yourcompany-oss', 2)];
  const { hosts, server } = await makeHosts(
    t,
    [
      { id: 'corp', orgs: ['yourcompany'], app: true },
      { id: 'oss', orgs: ['yourcompany-oss'], app: true },
    ],
    routes,
  );
  for (const org of ['yourcompany', 'yourcompany-oss']) {
    const repo = firstRead(hosts, `${server.url}/${org}/lib`);
    const host = hosts.find((entry) => entry.hostId === repo?.hostId);
    assert.ok(repo && host, org);
    assert.equal(tokenOf(await host.gitAuthEnv(repo)), `ghs_${org}`, org);
  }
});

test('TC-1226 an App entry with two organizations asks only for the installation of the first one', async (t) => {
  const { hosts, server } = await makeHosts(t, [{ id: 'corp', orgs: ['yourcompany', 'yourcompany-oss'], app: true }], installationRoutes('yourcompany', 1));
  const [host] = hosts;
  assert.ok(host);
  const token = tokenOf(await host.gitAuthEnv({ hostId: 'corp', owner: 'yourcompany-oss', name: 'lib' }));
  assert.equal(token, 'ghs_yourcompany');
  assert.deepEqual(
    server.requests.map((request) => request.path),
    [`${API}/orgs/yourcompany/installation`, `${API}/app/installations/1/access_tokens`],
  );
});
