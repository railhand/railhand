import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  matchesRequest,
  matchPath,
  readFixture,
  type FakeHttpReply,
  type FakeHttpRoute,
  type RecordedRequest,
} from './routes.ts';

export type { FakeHttpReply, FakeHttpRoute, RecordedRequest } from './routes.ts';

/** A running fake server. */
export interface FakeHttpServer {
  /** For example `http://127.0.0.1:41234`. */
  readonly url: string;
  readonly port: number;
  /** Every request, in order. */
  readonly requests: readonly RecordedRequest[];
  /** The requests that no route matched. */
  readonly unmatched: readonly RecordedRequest[];
  addRoute(route: FakeHttpRoute): void;
  /** The requests with this method and, when given, this exact path. */
  requestsTo(method: string, path?: string): RecordedRequest[];
  /** Throws when a request had no route. */
  assertNoUnmatched(): void;
  /** Stops the server, then throws when a request had no route. */
  close(): Promise<void>;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function toRequest(req: IncomingMessage, body: string): RecordedRequest {
  // The target is appended as text. With a base URL, a target such as `//repos/x` would be read as a host and the path `/x`.
  const url = new URL(`http://127.0.0.1${req.url ?? '/'}`);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(', ') : value;
  }
  return {
    method: req.method ?? 'GET',
    path: url.pathname,
    query: Object.fromEntries(url.searchParams),
    headers,
    body,
    json: parseJson(body),
    params: {},
  };
}

/** Writes one reply. `closing` is aborted by `close()`, which ends the wait of a delayed reply. */
async function send(res: ServerResponse, reply: FakeHttpReply, closing: AbortSignal): Promise<void> {
  if (reply.delayMs !== undefined) {
    const waited = await delay(reply.delayMs, true, { signal: closing }).catch(() => false);
    // The connection is closed then, so there is nothing to answer.
    if (!waited) return;
  }
  const headers = { ...reply.headers };
  let content: Buffer | string = reply.body ?? '';
  const hasHeader = (name: string): boolean => Object.keys(headers).some((key) => key.toLowerCase() === name);
  try {
    if (reply.json !== undefined) {
      content = JSON.stringify(reply.json);
      if (!hasHeader('content-type')) headers['content-type'] = 'application/json';
    } else if (reply.fixture !== undefined) {
      const fixture = await readFixture(reply.fixture);
      content = fixture.content;
      if (!hasHeader('content-type')) headers['content-type'] = fixture.contentType;
    }
  } catch (error) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`Fake server cannot read the fixture: ${(error as Error).message}`);
    return;
  }
  res.writeHead(reply.status ?? 200, headers);
  res.end(content);
}

/**
 * Starts a fake HTTP server on `127.0.0.1` with a random port (FR-903).
 * It answers from the route table in order (the first match wins), records every request,
 * and answers 404 to a request that no route matches. `close()` and `assertNoUnmatched()` then throw.
 * With a test context the server is closed after the test, so an unmatched request fails that test.
 */
export async function startFakeHttp(routes: FakeHttpRoute[], t?: TestContext): Promise<FakeHttpServer> {
  const table = [...routes];
  const counters = new WeakMap<FakeHttpRoute, number>();
  const requests: RecordedRequest[] = [];
  const unmatched: RecordedRequest[] = [];
  const closing = new AbortController();

  const pick = (route: FakeHttpRoute, request: RecordedRequest): FakeHttpReply => {
    if (route.reply !== undefined) return route.reply(request);
    if (route.sequence === undefined) return route;
    const index = counters.get(route) ?? 0;
    counters.set(route, index + 1);
    return route.sequence[Math.min(index, route.sequence.length - 1)] ?? route;
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const request = toRequest(req, await readBody(req));
    requests.push(request);
    for (const route of table) {
      const params = matchPath(route.path, request.path);
      if (params === undefined || !matchesRequest(route, request.method, request.query)) continue;
      request.params = params;
      await send(res, pick(route, request), closing.signal);
      return;
    }
    unmatched.push(request);
    await send(res, { status: 404, json: { error: `Fake server has no route for ${request.method} ${request.path}` }, headers: { 'x-fake-http-unmatched': '1' } }, closing.signal);
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(`Fake server failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;

  const assertNoUnmatched = (): void => {
    if (unmatched.length === 0) return;
    const list = unmatched.map((request) => `${request.method} ${request.path}`).join(', ');
    throw new Error(`The fake HTTP server got ${String(unmatched.length)} request(s) that no route matched: ${list}`);
  };
  let closed = false;
  const close = async (): Promise<void> => {
    if (!closed) {
      closed = true;
      closing.abort();
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
    assertNoUnmatched();
  };
  t?.after(close);

  return {
    url: `http://127.0.0.1:${String(port)}`,
    port,
    requests,
    unmatched,
    addRoute: (route) => {
      table.push(route);
    },
    requestsTo: (method, path) => requests.filter((request) => request.method === method && (path === undefined || request.path === path)),
    assertNoUnmatched,
    close,
  };
}
