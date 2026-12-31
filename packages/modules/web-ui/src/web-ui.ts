import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AuthProvider, Clock, ControlApi, ModuleLogger, RunMode, WebUi } from '@railhand/core-api';
import { configProblems, MIN_SECRET_LENGTH, problemsMessage, type WebBlock } from './config.ts';
import { localOrigins, publicOrigins, type Origins } from './csrf.ts';
import type { WebNotifier } from './notifier.ts';
import { makeServer } from './server.ts';
import { SessionManager } from './session.ts';
import { loadStatic, type StaticFile } from './static.ts';

/** What `WebUiServer` needs from the module context. */
export interface WebUiOptions {
  web: WebBlock;
  mode: RunMode;
  clock: Clock;
  logger: ModuleLogger;
  /** Hides secrets in an error text before it is cut (AC-804.5). */
  mask?: (text: string) => string;
  /** `ctx.isOrchError`: the text of such an error is meant for people and reaches the page (D-46). */
  isOrchError: (value: unknown) => boolean;
  notifier: WebNotifier;
  /** The session secret from `web.sessionSecretEnv`, when set. */
  secret?: string;
  /** Another folder for `static/`, for tests. */
  staticDir?: string;
  requestTimeoutMs?: number;
  /**
   * Makes the error of a start that is not allowed. The module gives `(message) => ctx.error('permanent', message)`,
   * so the engine can read a `kind`. Without it the error is a plain `Error`.
   */
  errorFactory?: (message: string) => Error;
}

/** Problems of the secret, in plain words. A random key is allowed only in local mode (AC-1702.1). */
export function secretProblems(web: WebBlock, mode: RunMode, secret: string | undefined): string[] {
  if (secret === undefined) {
    return mode === 'local' ? [] : [`The environment variable ${web.sessionSecretEnv ?? 'for the session secret'} is not set`];
  }
  return secret.length >= MIN_SECRET_LENGTH ? [] : [`The session secret needs at least ${String(MIN_SECRET_LENGTH)} characters`];
}

/** The `WebUi` of this module: a `node:http` server with one page. */
export class WebUiServer implements WebUi {
  readonly #options: WebUiOptions;
  #server: Server | undefined;

  constructor(options: WebUiOptions) {
    this.#options = options;
  }

  /** The port that the server listens on, or `undefined` when it is not running. */
  get port(): number | undefined {
    const address = this.#server?.address();
    return typeof address === 'object' && address !== null ? address.port : undefined;
  }

  async start(control: ControlApi, auth: AuthProvider): Promise<{ url: string }> {
    const { web, mode } = this.#options;
    const fail = this.#options.errorFactory ?? ((message: string) => new Error(message));
    if (this.#server !== undefined) throw fail('The web page is already running');
    const problems = [...configProblems(web, mode), ...secretProblems(web, mode, this.#options.secret)];
    if (auth.id === 'none' && mode !== 'local') problems.push('The login method "none" is allowed only in local mode');
    if (auth.id !== web.auth) problems.push(`web.auth is "${web.auth}" but the login method is "${auth.id}"`);
    if (problems.length > 0) throw fail(problemsMessage(problems));
    const files = await loadStatic(this.#options.staticDir);
    const origins: Origins = mode === 'local' ? { hosts: [], scheme: 'http' } : publicOrigins(web.publicUrl ?? '');
    const server = this.#build(control, auth, files, origins);
    const port = await listen(server, web.host, web.port, (bound) => {
      if (mode === 'local') origins.hosts.push(...localOrigins(bound).hosts);
    }).catch((error: unknown) => {
      throw fail(`The web page cannot listen on ${web.host}:${String(web.port)}: ${error instanceof Error ? error.message : 'unknown error'}`);
    });
    this.#server = server;
    return { url: mode === 'local' ? `http://127.0.0.1:${String(port)}` : new URL(web.publicUrl ?? '').origin };
  }

  #build(control: ControlApi, auth: AuthProvider, files: Map<string, StaticFile>, origins: Origins): Server {
    const { web, mode, clock, logger, notifier, secret } = this.#options;
    const key = Buffer.from(secret ?? randomBytes(32));
    const roles = web.roles === undefined ? {} : { roles: web.roles };
    const sessions = new SessionManager({ key, clock, hours: web.sessionHours, secure: mode !== 'local', ...roles });
    return makeServer({
      control,
      auth,
      mode,
      origins,
      sessions,
      notifier,
      files,
      logger,
      isOrchError: this.#options.isOrchError,
      ...(this.#options.mask === undefined ? {} : { mask: this.#options.mask }),
      clock,
      ...roles,
      ...(web.trustedProxies === undefined ? {} : { trustedProxies: web.trustedProxies }),
      ...(this.#options.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: this.#options.requestTimeoutMs }),
    });
  }

  async stop(): Promise<void> {
    const server = this.#server;
    this.#server = undefined;
    if (server === undefined) return;
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
      server.closeAllConnections();
    });
  }
}

function listen(server: Server, host: string, port: number, onListening: (boundPort: number) => void): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const address = server.address();
      const boundPort = typeof address === 'object' && address !== null ? address.port : port;
      onListening(boundPort);
      resolve(boundPort);
    });
  });
}
