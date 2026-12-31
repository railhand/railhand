import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthProvider, AuthRequest, AuthStep, AuthUser, ModuleLogger } from '@railhand/core-api';
import { readForm } from './body.ts';
import { addressOf } from './client-address.ts';
import { originOf, type Origins } from './csrf.ts';
import { sendRedirect, sendText } from './headers.ts';
import { continuePage, loginFormPage, messagePage } from './login-page.ts';
import type { SessionManager } from './session.ts';

const HTML = 'text/html; charset=utf-8';

/** What the login routes share. */
export interface LoginEnv {
  auth: AuthProvider;
  sessions: SessionManager;
  origins: Origins;
  logger: ModuleLogger;
  /** Hides secrets in an error text before it is cut (AC-804.5). */
  mask?: (text: string) => string;
  /** `ctx.isOrchError`: the text of such an error may reach the page (D-46). */
  isOrchError: (value: unknown) => boolean;
  /** The `web.trustedProxies` list (AC-1705.4). */
  trustedProxies?: readonly string[];
}

function authRequest(req: IncomingMessage, env: LoginEnv, form: Record<string, string>): AuthRequest {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const remoteAddress = addressOf(req, env.trustedProxies);
  return {
    query: Object.fromEntries(url.searchParams),
    form,
    origin: originOf(req.headers.host ?? '', env.origins),
    ...(remoteAddress === undefined ? {} : { remoteAddress }),
  };
}

function safeRedirect(target: string): boolean {
  return /^https?:\/\//.test(target) || (target.startsWith('/') && !target.startsWith('//'));
}

function sendStep(res: ServerResponse, env: LoginEnv, step: AuthStep, error?: string): void {
  const cookie = env.sessions.createLogin(step.saved);
  if (step.kind === 'redirect') {
    if (!safeRedirect(step.url)) throw new Error('The login method gave a bad redirect address');
    sendRedirect(res, step.url, { 'Set-Cookie': cookie });
    return;
  }
  sendText(res, error === undefined ? 200 : 401, HTML, loginFormPage(step.fields, error ?? step.error), { 'Set-Cookie': cookie });
}

/** The text for the log. It is masked before it is cut (AC-804.5). */
function failureText(error: unknown, env: LoginEnv): string {
  return error instanceof Error && error.message !== '' ? (env.mask?.(error.message) ?? error.message).slice(0, 200) : 'The login failed';
}

/** The text for the user. Only the text of an `OrchError` is shown. */
function shownText(error: unknown, env: LoginEnv): string {
  return env.isOrchError(error) ? failureText(error, env) : 'The login failed';
}

/** A logged-in user: sets the session cookie and removes the login cookie. */
export interface LoginDone {
  user: AuthUser;
  cookies: string[];
}

function finish(env: LoginEnv, user: AuthUser): LoginDone {
  return { user, cookies: [env.sessions.create(user).setCookie, env.sessions.clearLogin()] };
}

/** `GET /login`: starts the login. For the method `none` it goes back to the page. */
export async function loginStart(req: IncomingMessage, res: ServerResponse, env: LoginEnv): Promise<void> {
  if (env.auth.kind === 'none') {
    sendRedirect(res, '/');
    return;
  }
  sendStep(res, env, await env.auth.begin(authRequest(req, env, {})));
}

/** `GET /login/callback`: the identity provider sends the browser back here. Returns the user on success. */
export async function loginCallback(req: IncomingMessage, res: ServerResponse, env: LoginEnv): Promise<LoginDone | undefined> {
  const saved = env.sessions.readLogin(req.headers.cookie);
  if (env.auth.kind !== 'redirect' || saved === undefined) {
    sendText(res, 400, HTML, messagePage('Login expired', 'The login did not start here or it took too long.'), { 'Set-Cookie': env.sessions.clearLogin() });
    return undefined;
  }
  try {
    const done = finish(env, await env.auth.complete(authRequest(req, env, {}), saved));
    sendText(res, 200, HTML, continuePage(), { 'Set-Cookie': done.cookies });
    return done;
  } catch (error) {
    env.logger.warn('login failed', { provider: env.auth.id, reason: failureText(error, env) });
    sendText(res, 403, HTML, messagePage('Login failed', shownText(error, env)), { 'Set-Cookie': env.sessions.clearLogin() });
    return undefined;
  }
}

/** `POST /login`: the submitted form. The password is never logged. Returns the user on success. */
export async function loginSubmit(req: IncomingMessage, res: ServerResponse, env: LoginEnv): Promise<LoginDone | undefined> {
  const form = await readForm(req);
  const saved = env.sessions.readLogin(req.headers.cookie);
  if (env.auth.kind !== 'form' || saved === undefined) {
    sendText(res, 400, HTML, messagePage('Login expired', 'The login did not start here or it took too long.'), { 'Set-Cookie': env.sessions.clearLogin() });
    return undefined;
  }
  try {
    const done = finish(env, await env.auth.complete(authRequest(req, env, form), saved));
    sendRedirect(res, '/', { 'Set-Cookie': done.cookies });
    return done;
  } catch (error) {
    env.logger.warn('login failed', { provider: env.auth.id, reason: failureText(error, env) });
    sendStep(res, env, await env.auth.begin(authRequest(req, env, {})), shownText(error, env));
    return undefined;
  }
}
