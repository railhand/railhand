import { generateKeyPairSync, verify, type KeyObject } from 'node:crypto';
import type { TestContext } from 'node:test';
import type { CodeHost, ModuleInstance } from '@railhand/core-api';
import {
  blockExternalFetch,
  fixedClock,
  startFakeHttp,
  testModuleContext,
  type FakeHttpRoute,
  type FakeHttpServer,
  type FixedClock,
  type TestModuleContext,
} from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { API } from './helpers.ts';

export const APP_ID_ENV = 'RAILHAND_GITHUB_APP_ID';
export const KEY_ENV = 'RAILHAND_GITHUB_APP_KEY';
export const APP_ID = '123456';
export const START = '2026-10-28T10:00:00Z';

/** A new RSA key pair for one test. The private key is PKCS8 PEM. */
export function makeKeys(): { pem: string; publicKey: KeyObject } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), publicKey };
}

export interface JwtParts {
  header: Record<string, unknown>;
  payload: { iat: number; exp: number; iss: string };
  signatureOk: boolean;
}

/** Reads a JWT from an `Authorization: Bearer` header value and checks its RS256 signature. */
export function readJwt(authorization: string | undefined, publicKey: KeyObject): JwtParts {
  const jwt = (authorization ?? '').replace(/^Bearer /, '');
  const [head = '', body = '', signature = ''] = jwt.split('.');
  const json = (part: string): never => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as never;
  const signatureOk = verify('RSA-SHA256', Buffer.from(`${head}.${body}`), publicKey, Buffer.from(signature, 'base64url'));
  return { header: json(head), payload: json(body), signatureOk };
}

export interface AppRig {
  host: CodeHost;
  instance: ModuleInstance;
  server: FakeHttpServer;
  ctx: TestModuleContext;
  clock: FixedClock;
  count(method: string, path: string): number;
}

export interface AppRigOptions {
  secrets?: Record<string, string>;
  installationId?: number;
  orgs?: string[];
}

/** An expiry time `minutes` after the start time, as GitHub writes it. */
export function expiresIn(minutes: number): string {
  return new Date(Date.parse(START) + minutes * 60_000).toISOString().replace('.000Z', 'Z');
}

/** Starts a fake server and makes a GitHub App code host with the given routes. */
export async function makeAppHost(t: TestContext, routes: FakeHttpRoute[], options: AppRigOptions = {}): Promise<AppRig> {
  t.after(blockExternalFetch());
  const server = await startFakeHttp(routes, t);
  const clock = fixedClock(START);
  const ctx = await testModuleContext({ moduleId: 'github', secrets: options.secrets ?? {}, clock });
  const instance = await provider.create(
    {
      codeHosts: [
        {
          id: 'app',
          type: 'github',
          apiUrl: `${server.url}${API}`,
          orgs: options.orgs ?? ['yourcompany-oss'],
          botReviewer: 'none',
          reviewers: [],
          reviewerTeams: [],
          auth: {
            appIdEnv: APP_ID_ENV,
            privateKeyEnv: KEY_ENV,
            ...(options.installationId === undefined ? {} : { installationId: options.installationId }),
          },
        },
      ],
    },
    ctx,
  );
  const adapter = instance.adapters[0];
  if (adapter?.port !== 'CodeHost') throw new Error('The module made no code host');
  const count = (method: string, path: string): number => server.requests.filter((r) => r.method === method && r.path === path).length;
  return { host: adapter.adapter, instance, server, ctx, clock, count };
}
