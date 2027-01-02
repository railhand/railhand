import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CodeHostEntrySchema } from '../src/config.ts';
import { deriveSite } from '../src/site.ts';
import { API, graphqlRoute, makeHost, REPO } from './helpers.ts';

test('TC-1201 the site of github.com and of an Enterprise Server entry', () => {
  const dotcom = deriveSite('https://api.github.com');
  assert.equal(dotcom?.graphqlUrl, 'https://api.github.com/graphql');
  assert.equal(dotcom.webOrigin, 'https://github.com');
  const ghes = deriveSite('https://github.yourcompany.example/api/v3/');
  assert.equal(ghes?.apiUrl, 'https://github.yourcompany.example/api/v3');
  assert.equal(ghes.graphqlUrl, 'https://github.yourcompany.example/api/graphql');
  assert.equal(ghes.webOrigin, 'https://github.yourcompany.example');
  const residency = deriveSite('https://api.acme.ghe.com');
  assert.equal(residency?.webOrigin, 'https://acme.ghe.com');
  assert.equal(residency.graphqlUrl, 'https://api.acme.ghe.com/graphql');
  assert.equal(deriveSite('https://example.org/something'), undefined);
  assert.equal(deriveSite('not a url'), undefined);
});

test('TC-1201 the api. host form is only for data residency hosts under ghe.com', () => {
  for (const url of ['https://api.github.co', 'https://api.yourcompany.example', 'https://api.ghe.com', 'https://api.a.b.ghe.com', 'https://api.yourcompany.ghe.com.example']) {
    assert.equal(deriveSite(url), undefined, url);
  }
  assert.equal(deriveSite('https://API.Acme.GHE.com/')?.webOrigin, 'https://acme.ghe.com');
});

test('TC-1201 each host parses only the pull request URLs of its own web host', async (t) => {
  const { host, server } = await makeHost(t, []);
  assert.deepEqual(host.parsePullRequestUrl(`${server.url}/yourcompany-oss/demo-service/pull/7`), { repo: REPO, number: 7 });
  assert.deepEqual(host.parsePullRequestUrl(`${server.url}/yourcompany-oss/demo-service/pull/7/files`), { repo: REPO, number: 7 });
  assert.equal(host.parsePullRequestUrl(`${server.url}/yourcompany-oss/demo-service/issues/7`), undefined);
  assert.equal(host.parsePullRequestUrl('https://github.com/yourcompany-oss/demo-service/pull/7'), undefined);
  assert.equal(host.parsePullRequestUrl('https://github.yourcompany.example/o/r/pull/1'), undefined);
  assert.equal(host.parsePullRequestUrl(`${server.url.replace('http://', 'ftp://')}/yourcompany-oss/demo-service/pull/7`), undefined);
  assert.equal(host.parsePullRequestUrl(`${server.url}/yourcompany-oss/demo-service/pull/0`), undefined);
  assert.equal(host.parsePullRequestUrl('not a url'), undefined);
});

test('TC-1201 each host parses only the repository URLs of its own web host', async (t) => {
  const { host, server } = await makeHost(t, []);
  assert.deepEqual(host.parseRepositoryUrl(`${server.url}/yourcompany-oss/demo-service`), REPO);
  assert.deepEqual(host.parseRepositoryUrl(`${server.url}/yourcompany-oss/demo-service.git`), REPO);
  assert.deepEqual(host.parseRepositoryUrl(`${server.url}/yourcompany-oss/demo-service/`), REPO);
  assert.equal(host.parseRepositoryUrl(`${server.url}/yourcompany-oss`), undefined);
  assert.equal(host.parseRepositoryUrl(`${server.url}/yourcompany-oss/.git`), undefined);
  assert.equal(host.parseRepositoryUrl(`${server.url.replace('http://', 'ssh://')}/yourcompany-oss/demo-service`), undefined);
  assert.equal(host.parseRepositoryUrl(`${server.url}/yourcompany-oss/demo-service/pull/7`), undefined);
  assert.equal(host.parseRepositoryUrl('https://github.com/yourcompany-oss/demo-service'), undefined);
  assert.equal(host.parseRepositoryUrl('demo-service'), undefined);
  assert.equal(host.parseRepositoryUrl('not a url'), undefined);
});

test('TC-1201 the GraphQL URL of an Enterprise Server entry is the api/graphql path', async (t) => {
  const { host, server } = await makeHost(t, [
    { method: 'GET', path: `${API}/repos/yourcompany-oss/demo-service/pulls/7`, json: { node_id: 'PR_1', draft: true, number: 7 } },
    graphqlRoute({ markPullRequestReadyForReview: () => ({ json: { data: { markPullRequestReadyForReview: { pullRequest: { id: 'PR_1' } } } } }) }),
  ]);
  await host.markReady(REPO, 7);
  assert.equal(server.requestsTo('POST', '/api/graphql').length, 1);
});

test('TC-1201 only entries of type github make a code host', async (t) => {
  const { instance } = await makeHost(t, []);
  assert.equal(instance.adapters.length, 1);
  assert.equal(instance.adapters[0]?.id, 'public');
});

test('TC-1220 plain http to another computer is refused, and the message names the rule', () => {
  const urls = [
    'http://api.github.com',
    'http://github.yourcompany.example/api/v3',
    'http://api.yourcompany.ghe.com',
    'http://127.0.0.1.yourcompany.example/api/v3',
    'http://localhost.yourcompany.example/api/v3',
    'http://127.0.0.1@github.yourcompany.example/api/v3',
    'http://192.168.0.10/api/v3',
    'http://[::2]/api/v3',
  ];
  for (const apiUrl of urls) {
    assert.equal(deriveSite(apiUrl), undefined, apiUrl);
    const parsed = CodeHostEntrySchema.safeParse({ id: 'public', type: 'github', apiUrl, auth: { tokenEnv: 'RAILHAND_GITHUB_TOKEN' } });
    assert.match(parsed.error?.issues[0]?.message ?? '', /Plain http is accepted only for 127\.0\.0\.1, localhost and \[::1\]/, apiUrl);
  }
});

test('TC-1221 plain http to this computer is accepted, and the other URLs of the site stay on it', () => {
  for (const origin of ['http://127.0.0.1:8080', 'http://localhost:8080', 'http://[::1]:8080', 'http://LOCALHOST:8080']) {
    const site = deriveSite(`${origin}/api/v3`);
    const expected = origin.toLowerCase();
    assert.equal(site?.apiUrl, `${expected}/api/v3`, origin);
    assert.equal(site.graphqlUrl, `${expected}/api/graphql`, origin);
    assert.equal(site.webOrigin, expected, origin);
  }
});
