import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AuthProvider, AuthUser, Clock, ControlApi, ModuleLogger, RunMode } from '@railhand/core-api';
import type { ApiCall, ApiEnv, AuditEvent } from './api.ts';
import { HttpError } from './body.ts';
import type { WebBlock } from './config.ts';
import { hostAllowed, originAllowed, type Origins } from './csrf.ts';
import { sendJson, sendRedirect, setSecurityHeaders } from './headers.ts';
import { loginCallback, loginStart, loginSubmit, type LoginEnv } from './login.ts';
import type { WebNotifier } from './notifier.ts';
import { matchRoute } from './routes.ts';
import type { Session, SessionManager } from './session.ts';
import type { StaticFile } from './static.ts';

/** The time after which a request is stopped (AC-1701.2). */
export const REQUEST_TIMEOUT_MS = 30_000;

/** Everything the server needs. */
export interface ServerDeps {
  control: ControlApi;
  auth: AuthProvider;
  mode: RunMode;
  origins: Origins;
  sessions: SessionManager;
  notifier: WebNotifier;
  files: Map<string, StaticFile>;
  logger: ModuleLogger;
  /** Hides secrets in an error text before it is cut (AC-804.5). */
  mask?: (text: string) => string;
  /** `ctx.isOrchError`: the text of such an error may reach the page (D-46). */
  isOrchError: (value: unknown) => boolean;
  clock: Clock;
  roles?: WebBlock['roles'];
  trustedProxies?: WebBlock['trustedProxies'];
  requestTimeoutMs?: number;
}

function auditEvent(logger: ModuleLogger, event: AuditEvent): void {
  const { user, ...rest } = event;
  logger.info('audit', { ...rest, userId: user.id, userName: user.name });
}

/** Handles the requests of one server. */
export class RequestHandler {
  readonly #deps: ServerDeps;
  readonly #env: ApiEnv;
  readonly #login: LoginEnv;

  constructor(deps: ServerDeps) {
    this.#deps = deps;
    this.#env = {
      control: deps.control,
      mode: deps.mode,
      authKind: deps.auth.kind,
      sessions: deps.sessions,
      notifier: deps.notifier,
      isOrchError: deps.isOrchError,
      ...(deps.mask === undefined ? {} : { mask: deps.mask }),
      ...(deps.roles === undefined ? {} : { roles: deps.roles }),
      ...(deps.trustedProxies === undefined ? {} : { trustedProxies: deps.trustedProxies }),
      audit: (event) => {
        auditEvent(deps.logger, event);
      },
    };
    this.#login = {
      auth: deps.auth,
      sessions: deps.sessions,
      origins: deps.origins,
      logger: deps.logger,
      isOrchError: deps.isOrchError,
      ...(deps.mask === undefined ? {} : { mask: deps.mask }),
      ...(deps.trustedProxies === undefined ? {} : { trustedProxies: deps.trustedProxies }),
    };
  }

  /** The entry of `node:http`. It never throws. */
  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    setSecurityHeaders(res, this.#deps.sessions.sessionCookie.startsWith('__Host-'));
    res.setTimeout(this.#deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS, () => {
      sendJson(res, 503, { error: 'The request took too long' });
    });
    try {
      await this.#route(req, res);
    } catch (error) {
      this.#fail(res, error);
    }
  }

  #fail(res: ServerResponse, error: unknown): void {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message });
      return;
    }
    this.#deps.logger.error('request failed', { reason: error instanceof Error ? error.message : 'unknown error' });
    sendJson(res, 500, { error: 'internal error' });
  }

  async #route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!hostAllowed(req.headers, this.#deps.origins)) {
      sendJson(res, 403, { error: 'forbidden' });
      return;
    }
    const rawUrl = req.url ?? '';
    // WHATWG URL reads `\` as `/`, so a target such as `/\` cannot be parsed. `canParse` finds this before `new URL`.
    if (!rawUrl.startsWith('/') || rawUrl.startsWith('//') || !URL.canParse(rawUrl, 'http://localhost')) throw new HttpError(400, 'bad request');
    const url = new URL(rawUrl, 'http://localhost');
    const method = req.method ?? 'GET';
    const { pathname } = url;
    if (pathname === '/health') {
      this.#health(method, res);
    } else if (pathname.startsWith('/login')) {
      await this.#loginRoute(method, pathname, req, res);
    } else if (method === 'GET' && this.#deps.files.has(pathname)) {
      await this.#page(pathname, req, res);
    } else {
      await this.#api(method, url, req, res);
    }
  }

  #health(method: string, res: ServerResponse): void {
    if (method !== 'GET') throw new HttpError(405, 'method not allowed');
    sendJson(res, 200, { status: 'ok' });
  }

  async #loginRoute(method: string, pathname: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (method === 'GET' && pathname === '/login') {
      await loginStart(req, res, this.#login);
    } else if (method === 'GET' && pathname === '/login/callback') {
      await loginCallback(req, res, this.#login);
    } else if (method === 'POST' && pathname === '/login') {
      if (!originAllowed(req.headers, this.#deps.origins)) throw new HttpError(403, 'forbidden');
      await loginSubmit(req, res, this.#login);
    } else {
      throw new HttpError(404, 'not found');
    }
  }

  /** Static files are public. The page `/` needs a session, and with the method `none` it starts one. */
  async #page(pathname: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const file = this.#deps.files.get(pathname);
    if (file === undefined) throw new HttpError(404, 'not found');
    const headers: Record<string, string | string[]> = {};
    if (pathname === '/') {
      if (this.#deps.sessions.read(req.headers.cookie) === undefined) {
        if (this.#deps.auth.kind !== 'none') {
          sendRedirect(res, '/login');
          return;
        }
        const user = await this.#deps.auth.complete({ query: {}, form: {}, origin: '' }, {});
        headers['Set-Cookie'] = this.#deps.sessions.create(user).setCookie;
      }
    }
    res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': file.body.length, 'Cache-Control': 'no-store', ...headers });
    res.end(file.body);
  }

  async #api(method: string, url: URL, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const match = matchRoute(method, url.pathname);
    if (match === undefined) throw new HttpError(404, 'not found');
    if ('allow' in match) {
      sendJson(res, 405, { error: 'method not allowed' }, { Allow: match.allow.join(', ') });
      return;
    }
    const session = this.#deps.sessions.read(req.headers.cookie);
    if (session === undefined) throw new HttpError(401, 'not logged in');
    if (match.route.method === 'POST') this.#checkPost(req, session);
    const call: ApiCall = { req, res, url, session, env: this.#env, params: match.params };
    try {
      await match.route.handler(call);
    } catch (error) {
      if (match.route.method === 'GET' && !(error instanceof HttpError)) {
        this.#deps.logger.error('control api failed', { reason: error instanceof Error ? error.message : 'unknown error' });
        throw new HttpError(502, 'The orchestrator does not answer');
      }
      throw error;
    }
  }

  /** Every `POST` needs the own `Origin` and the CSRF token of the session (AC-1702.2). */
  #checkPost(req: IncomingMessage, session: Session): void {
    const token = req.headers['x-csrf-token'];
    const user: AuthUser = session.user;
    if (!originAllowed(req.headers, this.#deps.origins) || !this.#deps.sessions.checkCsrf(session, typeof token === 'string' ? token : undefined)) {
      auditEvent(this.#deps.logger, { action: 'refused-post', user, ok: false, detail: 'origin or CSRF token' });
      throw new HttpError(403, 'forbidden');
    }
  }
}

/** Makes the `node:http` server. It does not listen yet. */
export function makeServer(deps: ServerDeps): Server {
  const handler = new RequestHandler(deps);
  const timeout = deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const server = createServer(
    { headersTimeout: Math.min(15_000, timeout), requestTimeout: timeout, keepAliveTimeout: 5000, maxHeaderSize: 16_384 },
    (req, res) => {
      void handler.handle(req, res);
    },
  );
  server.maxConnections = 200;
  return server;
}
