import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testModuleContext } from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { createApiTokenAuth, sitesOf } from '../src/auth/api-token.ts';
import { SPACE_STATES } from './fake-confluence.ts';
import { FakeJira } from './fake-jira.ts';
import { EMAIL, EMAIL_ENV, fixtureRoute, makeModule, makeOnFake, TOKEN, TOKEN_ENV } from './helpers.ts';

const basic = `Basic ${Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64')}`;
const SITE = 'https://yourcompany.atlassian.net';

test('TC-1814 api-token sends basic auth with the email and the token on every call', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1' });
  const { tracker, server } = await makeOnFake(t, fake);
  await tracker.readIssue('PAY-1');
  assert.ok(server.requests.length > 1);
  for (const request of server.requests) assert.equal(request.headers.authorization, basic);
});

test('TC-1814 a missing variable is a permanent error that names it', async (t) => {
  const { tracker } = await makeOnFake(t, new FakeJira(), { secrets: { [EMAIL_ENV]: EMAIL } });
  await assert.rejects(tracker.readIssue('PAY-1'), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes(TOKEN_ENV));
});

test('TC-1814 a scoped token uses the gateway URLs with the cloud ID', async () => {
  assert.deepEqual(sitesOf(`${SITE}/`, undefined), { jira: SITE, confluence: `${SITE}/wiki` });
  assert.deepEqual(sitesOf(SITE, 'cloud-1'), {
    jira: 'https://api.atlassian.com/ex/jira/cloud-1',
    confluence: 'https://api.atlassian.com/ex/confluence/cloud-1/wiki',
  });
  const ctx = await testModuleContext({ secrets: { [EMAIL_ENV]: EMAIL, [TOKEN_ENV]: TOKEN } });
  const config = { method: 'api-token', emailEnv: EMAIL_ENV, tokenEnv: TOKEN_ENV, cloudId: 'cloud-1' } as const;
  const auth = createApiTokenAuth(config, SITE, ctx, 'http://127.0.0.1:1');
  assert.equal((await auth.sites()).jira, 'http://127.0.0.1:1/ex/jira/cloud-1');
  assert.equal(await auth.header(), basic);
});

test('TC-1814 check reads the current user and the Confluence space of the base page', async (t) => {
  const { instance, server } = await makeModule(
    t,
    [
      fixtureRoute('GET', '/rest/api/3/myself', 'myself.json'),
      { method: 'GET', path: '/wiki/rest/api/content/123456789', json: { id: '123456789', space: { key: 'ENG', name: 'Engineering' } } },
      { method: 'GET', path: '/wiki/rest/api/space/ENG/state', json: SPACE_STATES },
    ],
    { config: { confluence: { basePageId: '123456789' } } },
  );
  const result = await provider.check(instance);
  assert.equal(result.ok, true);
  assert.match(result.message, /Jane Doe/);
  assert.match(result.message, /ENG/);
  assert.equal(server.requestsTo('GET', '/wiki/rest/api/content/123456789')[0]?.query.expand, 'space');
  assert.match(result.warnings?.[0] ?? '', /check-workflow/);
});

test('TC-1814 check fails with kind permanent on 401 and says so for an instance that create did not make', async (t) => {
  const { instance } = await makeModule(t, [{ method: 'GET', path: '/rest/api/3/myself', status: 401, json: { message: 'Unauthorized' } }]);
  await assert.rejects(provider.check(instance), (error: Error & { kind?: string }) => error.kind === 'permanent');
  assert.equal((await provider.check({ adapters: [] })).ok, false);
});

test('TC-1814 the config rejects an unknown method and a wrong variable name and has the defaults', () => {
  assert.equal(provider.configSchema.safeParse({ atlassian: { siteUrl: SITE, auth: { method: 'oauth2-3lo' } } }).success, false);
  assert.equal(provider.configSchema.safeParse({ atlassian: { siteUrl: SITE, auth: { method: 'api-token', emailEnv: 'a', tokenEnv: 'T' } } }).success, false);
  const parsed = provider.configSchema.parse({ atlassian: { siteUrl: SITE, auth: { method: 'api-token', emailEnv: 'E', tokenEnv: 'T' } } });
  assert.deepEqual(
    [parsed.jira.label, parsed.jira.pollIntervalMinutes, parsed.jira.subTask, parsed.confluence.status.approved],
    ['railhand', 10, { issueType: 'Sub-task', linkType: 'Blocks' }, 'Approved'],
  );
});
