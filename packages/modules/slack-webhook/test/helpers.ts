import { startFakeHttp, testModuleContext, type FakeHttpServer, type TestModuleContext } from '@railhand/core-testkit';
import type { HttpInit } from '@railhand/core-api';
import type { TestContext } from 'node:test';

/** The path of the fake webhook. A real URL has the form `https://hooks.slack.com/services/T000/B000/XXXX`. */
export const HOOK_PATH = '/services/T000/B000/XXXX';

/** A fake Slack webhook that answers `ok` to every POST of the given paths. */
export async function fakeSlack(paths: string[] = [HOOK_PATH], t?: TestContext): Promise<FakeHttpServer> {
  return startFakeHttp(
    paths.map((path) => ({ method: 'POST', path, status: 200, body: 'ok' })),
    t,
  );
}

/** A module context with secrets (environment variables by name) and the logger lines it got. */
export async function slackContext(secrets: Record<string, string>): Promise<TestModuleContext> {
  return testModuleContext({ moduleId: 'slack-webhook', secrets });
}

/** The URL of a path on the fake server. */
export function hookUrl(server: FakeHttpServer, path: string = HOOK_PATH): string {
  return `${server.url}${path}`;
}

/** What the module gave to `ctx.http` in one call. */
export interface HttpCall {
  url: string;
  init: HttpInit | undefined;
}

/**
 * A copy of the context whose `ctx.http` acts like the core helper: it retries a `transient` error
 * `init.retries` times (default 3) and records each call. It never sleeps, so a test does not wait for the back-off.
 */
export function withCoreRetries(ctx: TestModuleContext): { ctx: TestModuleContext; calls: HttpCall[] } {
  const calls: HttpCall[] = [];
  const request = async (url: string, init?: HttpInit): Promise<Response> => {
    calls.push({ url, init });
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await ctx.http.request(url, init);
      } catch (error) {
        const transient = ctx.isOrchError(error) && error.kind === 'transient';
        if (!transient || attempt >= (init?.retries ?? 3)) throw error;
      }
    }
  };
  const http = {
    request,
    text: async (url: string, init?: HttpInit) => (await request(url, init)).text(),
    json: async <T>(url: string, init?: HttpInit) => (await (await request(url, init)).json()) as T,
  };
  return { ctx: { ...ctx, http }, calls };
}
