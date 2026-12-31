import type { SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { TestContext } from 'node:test';
import { blockExternalFetch, fixedClock, startFakeHttp, testModuleContext, type FakeHttpServer, type TestModuleContext } from '@railhand/core-testkit';
import { tokenFilePath } from '../src/auth/oauth2-3lo.ts';
import type { OAuth3loConfig, OAuthEndpoints, OAuthFile } from '../src/auth/oauth2-3lo.ts';
import type { StartProgram } from '../src/commands/login.ts';

export const SITE = 'https://yourcompany.atlassian.net';
export const CLIENT_ID_ENV = 'RAILHAND_OAUTH_ID';
export const CLIENT_SECRET_ENV = 'RAILHAND_OAUTH_SECRET';
export const NOW = '2026-10-28T10:00:00Z';

export const oauthConfig: OAuth3loConfig = {
  method: 'oauth2-3lo',
  clientIdEnv: CLIENT_ID_ENV,
  clientSecretEnv: CLIENT_SECRET_ENV,
  scopes: ['read:jira-work', 'offline_access'],
  callbackPort: 0,
};

export interface OAuthRig {
  server: FakeHttpServer;
  ctx: TestModuleContext;
  clock: ReturnType<typeof fixedClock>;
  endpoints: OAuthEndpoints;
  /** The bodies that the token endpoint got. */
  tokenBodies: Record<string, string>[];
}

/** A fake token endpoint and a fake `accessible-resources`, on 127.0.0.1. */
export async function makeRig(t: TestContext, secrets: Record<string, string> = { [CLIENT_ID_ENV]: 'client-1', [CLIENT_SECRET_ENV]: 'secret-1' }): Promise<OAuthRig> {
  t.after(blockExternalFetch());
  const tokenBodies: Record<string, string>[] = [];
  let counter = 0;
  const server = await startFakeHttp(
    [
      {
        method: 'POST',
        path: '/oauth/token',
        reply: (request) => {
          tokenBodies.push(request.json as Record<string, string>);
          counter += 1;
          return { json: { access_token: `access-${String(counter)}`, expires_in: 3600, refresh_token: `refresh-${String(counter)}`, scope: 'read:jira-work offline_access', token_type: 'Bearer' } };
        },
      },
      { method: 'GET', path: '/oauth/token/accessible-resources', json: [{ id: 'cloud-other', url: 'https://other.atlassian.net', name: 'other' }, { id: 'cloud-9', url: `${SITE}/`, name: 'yourcompany' }] },
    ],
    t,
  );
  const clock = fixedClock(NOW);
  const ctx = await testModuleContext({ moduleId: 'atlassian', secrets, clock });
  // On Windows the token file is in the home folder of the context. Its folder must exist for a test that writes the file by hand.
  await mkdir(dirname(tokenFilePath(ctx)), { recursive: true });
  const endpoints: OAuthEndpoints = { authorize: `${server.url}/authorize`, token: `${server.url}/oauth/token`, resources: `${server.url}/oauth/token/accessible-resources`, gateway: server.url };
  return { server, ctx, clock, endpoints, tokenBodies };
}

export function fileOf(expiresInMs: number, extra: Partial<OAuthFile> = {}): OAuthFile {
  return { schemaVersion: 1, cloudId: 'cloud-9', accessToken: 'access-old', accessTokenExpiresAt: new Date(Date.parse(NOW) + expiresInMs).toISOString(), refreshToken: 'refresh-old', ...extra };
}

/** One start of a program by the login. */
export interface StartCall {
  command: string;
  args: string[];
  options: SpawnOptions;
}

/** A `start` of the login that runs no program. It records the call, and the program ends with `exitCode`, or never without one. */
export function fakeStart(calls: StartCall[], exitCode: number | undefined, onStart: (call: StartCall) => void = () => undefined): StartProgram {
  return (command, args, options) => {
    const call = { command, args, options };
    calls.push(call);
    onStart(call);
    const child = Object.assign(new EventEmitter(), { unref: (): void => undefined });
    if (exitCode !== undefined) setImmediate(() => child.emit('exit', exitCode));
    return child;
  };
}
