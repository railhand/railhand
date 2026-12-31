import { spawn, type SpawnOptions } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { finished } from 'node:stream';
import type { CommandIo, ModuleCommand, ModuleContext } from '@railhand/core-api';
import { findCloudId } from '../auth/api-token.ts';
import {
  DEFAULT_ENDPOINTS,
  fileFrom,
  readClient,
  rejectOtherVersion,
  requestTokens,
  tokenFilePath,
  writeTokenFile,
  type OAuth3loConfig,
  type OAuthEndpoints,
} from '../auth/oauth2-3lo.ts';
import type { AtlassianConfig } from '../config.ts';

/** The part of a started program that the login watches. */
export interface StartedProgram {
  once(event: 'error', listener: (error: Error) => void): unknown;
  once(event: 'exit', listener: (code: number | null) => void): unknown;
  unref(): void;
}

/** Starts a program. The default is `spawn`. */
export type StartProgram = (command: string, args: string[], options: SpawnOptions) => StartedProgram;

/** Options of the login. Tests change them (the browser seam, the fake token server, the time limit). */
export interface LoginOptions {
  endpoints?: OAuthEndpoints;
  platform?: string;
  /** Opens the URL in the browser. The default runs `open`, `xdg-open` or `rundll32`. `loginEnded` aborts when nobody waits any more. */
  openBrowser?: (url: string, loginEnded: AbortSignal) => Promise<void>;
  /** Starts `xdg-open` (Linux). Default `spawn`. */
  start?: StartProgram;
  /** How long the login waits for the browser. Default 5 minutes. */
  timeoutMs?: number;
  /** The environment that the browser program may use. Default `process.env`. Only the variables of `BROWSER_ENV` are passed on. */
  env?: Readonly<Record<string, string | undefined>>;
}

const DEFAULT_TIMEOUT_MS = 300_000;
const DONE_PAGE = 'The login is done. You can close this tab and go back to the terminal.';
const FAILED_PAGE = 'The login failed. Go back to the terminal to see the reason.';

/** The variables that the browser program needs. It gets no other variable, so it never sees a secret. The same list as the `desktop` module. */
const BROWSER_ENV = ['PATH', 'HOME', 'DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'SystemRoot', 'USERPROFILE', 'LANG', 'WAYLAND_DISPLAY'];

function allowedEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const copy: Record<string, string> = {};
  for (const name of BROWSER_ENV) {
    const value = env[name];
    if (value !== undefined) copy[name] = value;
  }
  return copy;
}

/** The command and the arguments that open a URL without a shell. */
export function browserCommand(url: string, platform: string): { command: string; args: string[] } {
  if (platform === 'darwin') return { command: 'open', args: [url] };
  if (platform === 'win32') return { command: 'rundll32', args: ['url.dll,FileProtocolHandler', url] };
  return { command: 'xdg-open', args: [url] };
}

/**
 * Starts a program and never stops it. `xdg-open` can run the browser as its own child, and `ctx.exec` stops the whole process group
 * of a program, so the browser would close. So the program gets its own group and no pipes. The promise ends with the program, or with
 * the login, because `xdg-open` can live as long as the browser.
 */
function openDetached(start: StartProgram, command: string, args: string[], env: Record<string, string>, loginEnded: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = start(command, args, { env, detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${String(code ?? -1)}`));
    });
    loginEnded.addEventListener('abort', () => {
      resolve();
    });
    child.unref();
  });
}

function defaultBrowser(ctx: ModuleContext, platform: string, options: LoginOptions): (url: string, loginEnded: AbortSignal) => Promise<void> {
  return async (url, loginEnded) => {
    const { command, args } = browserCommand(url, platform);
    const env = allowedEnv(options.env ?? process.env);
    // `open` (macOS) and `rundll32` (Windows) give the URL to the system and end at once. The browser is not their child.
    if (platform !== 'darwin' && platform !== 'win32') return openDetached(options.start ?? spawn, command, args, env, loginEnded);
    const result = await ctx.exec(command, args, { timeoutMs: 10_000, env });
    if (result.exitCode !== 0) throw new Error(`${command} exited with code ${String(result.exitCode)}`);
  };
}

/** The URL that the person opens (the authorization page of Atlassian). */
export function authorizeUrl(endpoints: OAuthEndpoints, config: OAuth3loConfig, clientId: string, redirectUri: string, state: string): string {
  const url = new URL(endpoints.authorize);
  const query = { audience: 'api.atlassian.com', client_id: clientId, scope: config.scopes.join(' '), redirect_uri: redirectUri, state, response_type: 'code', prompt: 'consent' };
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  return url.toString();
}

/** A local server on 127.0.0.1 that waits for the redirect of the browser (`/callback?code=...&state=...`). */
interface CallbackServer {
  server: Server;
  redirectUri: string;
  /** Resolves with the code. Rejects when the browser returns an error. */
  code: Promise<string>;
  /** Answers the browser that waits for the result of the token exchange. Without a waiting browser it does nothing. */
  finish(status: number, message: string): Promise<void>;
  /** The answers that are being sent. `stop` waits for them, so the browser gets the whole page. */
  sent: Promise<void>[];
}

/**
 * Sends the answer page. It resolves when the page was sent or when the browser closed the connection before. The
 * callback of `res.end` never runs for a closed connection, so it cannot be used here.
 */
function send(res: ServerResponse, status: number, message: string): Promise<void> {
  return new Promise<void>((resolve) => {
    finished(res, () => {
      resolve();
    });
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`${message}\n`);
  });
}

function sameState(actual: string | null, expected: string): boolean {
  if (actual === null) return false;
  const left = Buffer.from(actual, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function parseCallbackUrl(raw: string | undefined): URL | undefined {
  try {
    return new URL(raw ?? '/', 'http://127.0.0.1');
  } catch {
    return undefined;
  }
}

async function listen(ctx: ModuleContext, port: number, state: string): Promise<CallbackServer> {
  const { promise: code, resolve: resolveCode, reject: rejectCode } = Promise.withResolvers<string>();
  // The browser may answer before `waitForCode` runs. The race still gets the error.
  code.catch(() => undefined);
  const sent: Promise<void>[] = [];
  let waiting: ServerResponse | undefined;
  const server = createServer((req, res) => {
    const answer = (status: number, message: string): void => {
      sent.push(send(res, status, message));
    };
    const url = parseCallbackUrl(req.url);
    if (url === undefined) {
      answer(400, 'Bad request.');
      return;
    }
    const error = url.searchParams.get('error');
    const value = url.searchParams.get('code');
    if (url.pathname !== '/callback') {
      answer(404, 'Not found');
    } else if (!sameState(url.searchParams.get('state'), state)) {
      answer(400, 'The state value is wrong. Start the login again.');
    } else if (error !== null) {
      answer(400, `Atlassian returned the error: ${error}`);
      rejectCode(new Error(`Atlassian returned the error "${error}" ${url.searchParams.get('error_description') ?? ''}`.trim()));
    } else if (value === null) {
      answer(400, 'The code is missing.');
    } else if (waiting !== undefined) {
      answer(409, 'The login is already running.');
    } else {
      // The answer comes after the token exchange, so the page never says "done" for a login that failed.
      waiting = res;
      resolveCode(value);
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      throw ctx.error('permanent', `The port ${String(port)} is busy. Stop the program that uses it, or change atlassian.auth.callbackPort (and the callback URL of the OAuth app) to a free port.`);
    }
    throw error;
  });
  const address = server.address() as AddressInfo;
  const finish = async (status: number, message: string): Promise<void> => {
    if (waiting === undefined) return;
    const res = waiting;
    waiting = undefined;
    sent.push(send(res, status, message));
    await Promise.allSettled(sent);
  };
  return { server, redirectUri: `http://127.0.0.1:${String(address.port)}/callback`, code, finish, sent };
}

async function stop(callback: CallbackServer): Promise<void> {
  await Promise.allSettled(callback.sent);
  callback.server.closeAllConnections();
  await new Promise<void>((resolve) => {
    callback.server.close(() => {
      resolve();
    });
  });
}

/** Waits for the code of the browser, at most `timeoutMs`. */
async function waitForCode(ctx: ModuleContext, callback: CallbackServer, timeoutMs: number): Promise<string> {
  const abort = new AbortController();
  const timeout = ctx.clock.sleep(timeoutMs, abort.signal).then((): never => {
    throw new Error('The browser did not come back in time. Run the login again.');
  });
  timeout.catch(() => undefined);
  try {
    return await Promise.race([callback.code, timeout]);
  } finally {
    abort.abort();
  }
}

/** Opens the browser. A failure only prints a hint, because the URL is on the screen. It never rejects. */
async function openUrl(open: () => Promise<void>, io: CommandIo): Promise<void> {
  try {
    await open();
  } catch (error) {
    io.err(`The browser did not open (${(error as Error).message}). Open the URL by hand.\n`);
  }
}

/** Asks for the tokens, saves them and tells the browser. A failure is told to the browser and thrown again. */
async function exchange(config: AtlassianConfig, ctx: ModuleContext, io: CommandIo, callback: CallbackServer, code: string, client: { clientId: string; clientSecret: string }, options: LoginOptions): Promise<void> {
  const endpoints = options.endpoints ?? DEFAULT_ENDPOINTS;
  try {
    const answer = await requestTokens(ctx, endpoints, { grant_type: 'authorization_code', client_id: client.clientId, client_secret: client.clientSecret, code, redirect_uri: callback.redirectUri });
    const cloudId = await findCloudId(ctx, endpoints.resources, answer.access_token, config.atlassian.siteUrl);
    const path = tokenFilePath(ctx, options.platform);
    await writeTokenFile(ctx, path, fileFrom(answer, ctx.clock.now(), cloudId));
    await callback.finish(200, DONE_PAGE);
    io.out(`Logged in to ${config.atlassian.siteUrl}. The tokens are in ${path}.\n`);
  } catch (error) {
    await callback.finish(500, FAILED_PAGE);
    throw error;
  }
}

async function runLogin(config: AtlassianConfig, auth: OAuth3loConfig, ctx: ModuleContext, io: CommandIo, options: LoginOptions): Promise<void> {
  const endpoints = options.endpoints ?? DEFAULT_ENDPOINTS;
  const client = await readClient(ctx, auth);
  // A token file of another version is never replaced (D-20), so stop before the browser opens.
  await rejectOtherVersion(ctx, tokenFilePath(ctx, options.platform));
  const state = randomBytes(16).toString('hex');
  const callback = await listen(ctx, auth.callbackPort, state);
  let opened: Promise<void> = Promise.resolve();
  const ended = new AbortController();
  try {
    const url = authorizeUrl(endpoints, auth, client.clientId, callback.redirectUri, state);
    io.out(`Open this URL in the browser and allow the access:\n${url}\n`);
    // The browser call runs next to the wait. The browser page waits for the token exchange.
    const open = options.openBrowser ?? defaultBrowser(ctx, options.platform ?? process.platform, options);
    opened = openUrl(() => open(url, ended.signal), io);
    const code = await waitForCode(ctx, callback, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    await exchange(config, ctx, io, callback, code, client, options);
  } finally {
    ended.abort();
    await stop(callback);
    await opened;
  }
}

/**
 * `railhand atlassian login` (AC-1809.2). It opens the browser, gets the code on `http://127.0.0.1:<port>/callback`,
 * asks for the tokens and keeps them in `oauth.json` with the file mode 600. Exit 0: logged in, 1: the login failed,
 * 2: wrong call or the method is not `oauth2-3lo`.
 */
export function makeLoginCommand(config: AtlassianConfig, ctx: ModuleContext, options: LoginOptions = {}): ModuleCommand {
  return {
    name: 'login',
    description: 'Log in to Atlassian with OAuth 2.0 (3LO) in the browser',
    async run(args: string[], io: CommandIo): Promise<number> {
      const auth = config.atlassian.auth;
      if (args.length > 0) {
        io.err('Usage: railhand atlassian login\n');
        return 2;
      }
      if (auth.method !== 'oauth2-3lo') {
        io.err(`The login is only for atlassian.auth.method oauth2-3lo. This config uses ${auth.method}.\n`);
        return 2;
      }
      try {
        await runLogin(config, auth, ctx, io, options);
        return 0;
      } catch (error) {
        io.err(`ERROR: ${(error as Error).message}\n`);
        return 1;
      }
    },
  };
}
