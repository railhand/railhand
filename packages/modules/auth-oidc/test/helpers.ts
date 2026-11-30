import type { AuthRequest, AuthUser } from '@railhand/core-api';
import { fixedClock, testModuleContext, type FixedClock, type TestModuleContext } from '@railhand/core-testkit';
import { OidcAuthProvider, OidcBlockSchema, type OidcBlock } from '../src/index.ts';
import { CLIENT_ID, CLIENT_SECRET, REDIRECT, SECRET_ENV, type FakeOidc } from './fake-oidc.ts';

export const START_TIME = '2026-10-28T10:00:00Z';

/** A provider with its context, clock and the fake OIDC server. */
export interface Setup {
  provider: OidcAuthProvider;
  ctx: TestModuleContext;
  clock: FixedClock;
  oidc: FakeOidc;
}

export async function setup(oidc: FakeOidc, config: Partial<OidcBlock> = {}, secrets: Record<string, string> = { [SECRET_ENV]: CLIENT_SECRET }): Promise<Setup> {
  const clock = fixedClock(START_TIME);
  const ctx = await testModuleContext({ moduleId: 'oidc', secrets, clock });
  const block = OidcBlockSchema.parse({ issuer: oidc.issuer, clientId: CLIENT_ID, clientSecretEnv: SECRET_ENV, redirectUrl: REDIRECT, ...config });
  return { provider: new OidcAuthProvider(ctx, block), ctx, clock, oidc };
}

/** One full login: begin, the browser visit at the provider, and the callback. */
export async function login(s: Setup, query: Record<string, string> = {}): Promise<AuthUser> {
  const step = await s.provider.begin();
  if (step.kind !== 'redirect') throw new Error('expected a redirect step');
  const { code, state } = s.oidc.authorize(step.url);
  return s.provider.complete(request({ code, state, ...query }), step.saved);
}

export function request(query: Record<string, string> = {}): AuthRequest {
  return { query, form: {}, origin: 'http://127.0.0.1:8787' };
}

/** The text of every logger line, to search for secrets. */
export function logText(ctx: TestModuleContext): string {
  return JSON.stringify(ctx.logs);
}
