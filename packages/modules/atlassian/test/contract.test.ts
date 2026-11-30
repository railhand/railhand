import { after, before, describe } from 'node:test';
import type { DocsStore, IssueTracker, Notifier, StateStore } from '@railhand/core-api';
import {
  blockExternalFetch,
  describeDocsStoreContract,
  describeIssueTrackerContract,
  describeModuleProviderContract,
  describeNotifierContract,
  describeStateStoreContract,
  startFakeHttp,
  testModuleContext,
  type FakeHttpServer,
} from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { FakeConfluence } from './fake-confluence.ts';
import { FakeJira } from './fake-jira.ts';
import { EMAIL, EMAIL_ENV, TOKEN, TOKEN_ENV } from './helpers.ts';

const servers: FakeHttpServer[] = [];
let restoreFetch: (() => void) | undefined;

before(() => {
  restoreFetch = blockExternalFetch();
});

after(async () => {
  restoreFetch?.();
  for (const server of servers) await server.close();
});

async function fresh(): Promise<{ tracker: IssueTracker; store: StateStore }> {
  const fake = new FakeJira();
  fake.addStart('PAY-1');
  const server = await startFakeHttp(fake.routes());
  servers.push(server);
  const ctx = await testModuleContext({ moduleId: 'atlassian', secrets: { [EMAIL_ENV]: EMAIL, [TOKEN_ENV]: TOKEN } });
  const config = provider.configSchema.parse({ atlassian: { siteUrl: server.url, auth: { method: 'api-token', emailEnv: EMAIL_ENV, tokenEnv: TOKEN_ENV } } });
  const instance = await provider.create(config, ctx);
  const tracker = instance.adapters.find((entry) => entry.port === 'IssueTracker');
  const store = instance.adapters.find((entry) => entry.port === 'StateStore');
  if (tracker?.port !== 'IssueTracker' || store?.port !== 'StateStore') throw new Error('The module made no tracker or state store');
  return { tracker: tracker.adapter, store: store.adapter };
}

describe('TC-1816 the jira adapters pass the IssueTracker contract', () => {
  describeIssueTrackerContract('IssueTracker', async () => (await fresh()).tracker);
});

describe('TC-1816 the jira adapters pass the StateStore contract', () => {
  describeStateStoreContract('StateStore', async () => (await fresh()).store);
});

describe('TC-1816 atlassian passes the ModuleProvider contract', () => {
  describeModuleProviderContract('ModuleProvider', () => provider, {
    packageDir: `${import.meta.dirname}/..`,
    validConfig: { atlassian: { siteUrl: 'https://yourcompany.atlassian.net', auth: { method: 'api-token', emailEnv: EMAIL_ENV, tokenEnv: TOKEN_ENV } } },
  });
});

async function freshDocs(): Promise<DocsStore> {
  const fake = new FakeConfluence();
  const server = await startFakeHttp([...new FakeJira().routes(), ...fake.routes()]);
  servers.push(server);
  const ctx = await testModuleContext({ moduleId: 'atlassian', secrets: { [EMAIL_ENV]: EMAIL, [TOKEN_ENV]: TOKEN } });
  const config = provider.configSchema.parse({ atlassian: { siteUrl: server.url, auth: { method: 'api-token', emailEnv: EMAIL_ENV, tokenEnv: TOKEN_ENV } }, confluence: { basePageId: fake.baseId } });
  const entry = (await provider.create(config, ctx)).adapters.find((adapter) => adapter.port === 'DocsStore');
  if (entry?.port !== 'DocsStore') throw new Error('The module made no docs store');
  return entry.adapter;
}

async function freshNotifier(): Promise<Notifier> {
  const server = await startFakeHttp([{ method: 'POST', path: '/rest/api/3/issue/:key/comment', json: { id: '1' } }]);
  servers.push(server);
  const ctx = await testModuleContext({ moduleId: 'atlassian', secrets: { [EMAIL_ENV]: EMAIL, [TOKEN_ENV]: TOKEN } });
  const config = provider.configSchema.parse({ atlassian: { siteUrl: server.url, auth: { method: 'api-token', emailEnv: EMAIL_ENV, tokenEnv: TOKEN_ENV } } });
  const entry = (await provider.create(config, ctx)).adapters.find((adapter) => adapter.port === 'Notifier');
  if (entry?.port !== 'Notifier') throw new Error('The module made no notifier');
  return entry.adapter;
}

describe('TC-1818 the confluence adapter passes the DocsStore contract', () => {
  describeDocsStoreContract('DocsStore', freshDocs, { storyKey: 'PAY-1' });
});

describe('TC-1817 the jira-mention adapter passes the Notifier contract', () => {
  describeNotifierContract('Notifier', freshNotifier);
});
