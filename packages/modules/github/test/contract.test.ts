import { after, before, describe } from 'node:test';
import type { CodeHost } from '@railhand/core-api';
import {
  blockExternalFetch,
  describeCodeHostContract,
  describeModuleProviderContract,
  startFakeHttp,
  testModuleContext,
  type FakeHttpServer,
} from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { fakeGithubRoutes } from './fake-github.ts';
import { API, REPO, TOKEN, TOKEN_ENV } from './helpers.ts';

const servers: FakeHttpServer[] = [];
let restoreFetch: (() => void) | undefined;

before(() => {
  restoreFetch = blockExternalFetch();
});

after(async () => {
  restoreFetch?.();
  // `close` throws for a server that got a request without a route. All servers are closed before the first failure is
  // thrown, because one open server keeps the process running.
  const closed = await Promise.allSettled(servers.map((server) => server.close()));
  for (const result of closed) if (result.status === 'rejected') throw result.reason;
});

async function freshHost(): Promise<CodeHost> {
  const server = await startFakeHttp(fakeGithubRoutes());
  servers.push(server);
  const ctx = await testModuleContext({ moduleId: 'github', secrets: { [TOKEN_ENV]: TOKEN } });
  const instance = await provider.create(
    {
      codeHosts: [
        {
          id: 'public',
          type: 'github',
          apiUrl: `${server.url}${API}`,
          orgs: ['yourcompany-oss'],
          botReviewer: 'copilot',
          reviewers: [],
          reviewerTeams: [],
          auth: { tokenEnv: TOKEN_ENV },
        },
      ],
    },
    ctx,
  );
  const adapter = instance.adapters[0];
  if (adapter?.port !== 'CodeHost') throw new Error('The module made no code host');
  return adapter.adapter;
}

describe('TC-1213 github passes the CodeHost contract', () => {
  describeCodeHostContract('CodeHost', freshHost, { repo: REPO, head: 'proj-12-part-1' });
});

describe('TC-1213 github passes the ModuleProvider contract', () => {
  describeModuleProviderContract('ModuleProvider', () => provider, {
    packageDir: `${import.meta.dirname}/..`,
    validConfig: {
      codeHosts: [{ id: 'public', type: 'github', apiUrl: 'https://api.github.com', orgs: ['yourcompany-oss'], botReviewer: 'copilot', auth: { tokenEnv: TOKEN_ENV } }],
    },
  });
});
