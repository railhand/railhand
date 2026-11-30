import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { CodeHost, ModuleInstance, RepoRef } from '@railhand/core-api';
import {
  blockExternalFetch,
  startFakeHttp,
  testModuleContext,
  type FakeHttpReply,
  type FakeHttpRoute,
  type FakeHttpServer,
  type RecordedRequest,
  type TestModuleContext,
} from '@railhand/core-testkit';
import provider from '../src/index.ts';

export const FIXTURES = join(import.meta.dirname, 'fixtures');
export const REPO: RepoRef = { hostId: 'public', owner: 'yourcompany-oss', name: 'demo-service' };
export const TOKEN_ENV = 'RAILHAND_GITHUB_TOKEN';
export const TOKEN = 'ghp_testtoken';
/** The prefix of every REST path of the fake server (GitHub Enterprise Server style). */
export const API = '/api/v3';
export const REPO_PATH = `${API}/repos/${REPO.owner}/${REPO.name}`;

/** The path of a JSON fixture file. */
export function fixture(name: string): string {
  return join(FIXTURES, name);
}

/** A route that answers from a fixture file. */
export function fixtureRoute(method: string, path: string, name: string, extra: Partial<FakeHttpRoute> = {}): FakeHttpRoute {
  return { method, path, fixture: fixture(name), ...extra };
}

/** A GraphQL route. The first key that the query text contains picks the handler. */
export function graphqlRoute(handlers: Record<string, (variables: Record<string, unknown>) => FakeHttpReply>): FakeHttpRoute {
  return {
    method: 'POST',
    path: '/api/graphql',
    reply: (request: RecordedRequest): FakeHttpReply => {
      const body = request.json as { query?: string; variables?: Record<string, unknown> } | undefined;
      const query = body?.query ?? '';
      for (const [key, handler] of Object.entries(handlers)) {
        if (query.includes(key)) return handler(body?.variables ?? {});
      }
      return { status: 200, json: { data: null, errors: [{ type: 'NOT_FOUND', message: `No handler for ${query.slice(0, 40)}` }] } };
    },
  };
}

/** A Link header for the next page of a paged route. */
export function nextLink(request: RecordedRequest, page: number): string {
  const url = new URL(`http://${request.headers.host ?? ''}${request.path}`);
  for (const [name, value] of Object.entries(request.query)) url.searchParams.set(name, value);
  url.searchParams.set('page', String(page));
  return `<${url.toString()}>; rel="next"`;
}

export interface HostOptions {
  botReviewer?: 'copilot' | 'none';
  reviewers?: string[];
  reviewerTeams?: string[];
  orgs?: string[];
  secrets?: Record<string, string>;
  clock?: TestModuleContext['clock'];
}

export interface TestHost {
  host: CodeHost;
  instance: ModuleInstance;
  server: FakeHttpServer;
  ctx: TestModuleContext;
}

/** Starts a fake server with the routes and makes the code host `public` through the provider. */
export async function makeHost(t: TestContext, routes: FakeHttpRoute[], options: HostOptions = {}): Promise<TestHost> {
  t.after(blockExternalFetch());
  const server = await startFakeHttp(routes, t);
  const ctx = await testModuleContext({
    moduleId: 'github',
    secrets: options.secrets ?? { [TOKEN_ENV]: TOKEN },
    ...(options.clock === undefined ? {} : { clock: options.clock }),
  });
  const instance = await provider.create(
    {
      codeHosts: [
        {
          id: 'public',
          type: 'github',
          apiUrl: `${server.url}${API}`,
          orgs: options.orgs ?? ['yourcompany-oss'],
          botReviewer: options.botReviewer ?? 'copilot',
          reviewers: options.reviewers ?? [],
          reviewerTeams: options.reviewerTeams ?? [],
          auth: { tokenEnv: TOKEN_ENV },
        },
      ],
    },
    ctx,
  );
  const adapter = instance.adapters[0];
  if (adapter?.port !== 'CodeHost') throw new Error('The module made no code host');
  return { host: adapter.adapter, instance, server, ctx };
}

/** The `retries` option of each call that goes through `ctx.http`, by method and path. Use it to check that a POST is sent once. */
export function watchRetries(ctx: TestModuleContext): Map<string, number | undefined> {
  const seen = new Map<string, number | undefined>();
  const note = (url: string, init?: { method?: string; retries?: number }): void => {
    seen.set(`${init?.method ?? 'GET'} ${new URL(url).pathname}`, init?.retries);
  };
  const http = ctx.http;
  ctx.http = {
    request: (url, init) => {
      note(url, init);
      return http.request(url, init);
    },
    text: (url, init) => {
      note(url, init);
      return http.text(url, init);
    },
    json: (url, init) => {
      note(url, init);
      return http.json(url, init);
    },
  };
  return seen;
}
