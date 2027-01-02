import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { IssueTracker, ModuleInstance, RunMode, StateStore } from '@railhand/core-api';
import type {
  fixedClock} from '@railhand/core-testkit';
import {
  blockExternalFetch,
  startFakeHttp,
  testModuleContext,
  type FakeHttpRoute,
  type FakeHttpServer,
  type TestModuleContext,
} from '@railhand/core-testkit';
import provider from '../src/index.ts';
import type { FakeJira } from './fake-jira.ts';

export const FIXTURES = join(import.meta.dirname, 'fixtures');
export const EMAIL_ENV = 'RAILHAND_ATLASSIAN_EMAIL';
export const TOKEN_ENV = 'RAILHAND_ATLASSIAN_TOKEN';
export const EMAIL = 'jdoe@yourcompany.example';
export const TOKEN = 'api-token-value';

/** The path of a JSON fixture file. */
export function fixture(name: string): string {
  return join(FIXTURES, name);
}

/** A route that answers from a fixture file. */
export function fixtureRoute(method: string, path: string, name: string, extra: Partial<FakeHttpRoute> = {}): FakeHttpRoute {
  return { method, path, fixture: fixture(name), ...extra };
}

export interface MakeOptions {
  /** Config changes. `jira` and `confluence` are merged into the defaults. */
  config?: { jira?: unknown; confluence?: unknown; userEmail?: string };
  mode?: RunMode;
  clock?: ReturnType<typeof fixedClock>;
  secrets?: Record<string, string>;
  /** The home folder of `ctx.paths`. Default: the folder that `testModuleContext` makes. */
  home?: string;
}

export interface Made {
  instance: ModuleInstance;
  tracker: IssueTracker;
  store: StateStore;
  server: FakeHttpServer;
  ctx: TestModuleContext;
}

/** The parts of the context that a test sets only when it needs them. */
function overridesOf({ clock, home }: MakeOptions): { clock?: ReturnType<typeof fixedClock>; home?: string } {
  return { ...(clock === undefined ? {} : { clock }), ...(home === undefined ? {} : { home }) };
}

/** Starts a fake server with the routes and makes the module through the provider. */
export async function makeModule(t: TestContext, routes: FakeHttpRoute[], options: MakeOptions = {}): Promise<Made> {
  t.after(blockExternalFetch());
  const server = await startFakeHttp(routes, t);
  const ctx = await testModuleContext({
    moduleId: 'atlassian',
    mode: options.mode ?? 'local',
    secrets: options.secrets ?? { [EMAIL_ENV]: EMAIL, [TOKEN_ENV]: TOKEN },
    ...overridesOf(options),
  });
  const parsed = provider.configSchema.parse({
    atlassian: {
      siteUrl: server.url,
      auth: { method: 'api-token', emailEnv: EMAIL_ENV, tokenEnv: TOKEN_ENV },
      ...(options.config?.userEmail === undefined ? {} : { userEmail: options.config.userEmail }),
    },
    jira: options.config?.jira ?? {},
    confluence: options.config?.confluence ?? {},
  } satisfies Record<string, unknown>);
  const instance = await provider.create(parsed, ctx);
  const tracker = instance.adapters.find((entry) => entry.port === 'IssueTracker');
  const store = instance.adapters.find((entry) => entry.port === 'StateStore');
  if (tracker?.port !== 'IssueTracker' || store?.port !== 'StateStore') throw new Error('The module made no tracker or state store');
  return { instance, tracker: tracker.adapter, store: store.adapter, server, ctx };
}

/** Makes the module on a stateful fake Jira. */
export async function makeOnFake(t: TestContext, fake: FakeJira, options: MakeOptions = {}): Promise<Made & { fake: FakeJira }> {
  return { ...(await makeModule(t, fake.routes(), options)), fake };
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
