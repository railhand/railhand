import { request, type IncomingHttpHeaders } from 'node:http';
import type { TestContext } from 'node:test';
import { isOrchError, type AuthProvider, type RunMode } from '@railhand/core-api';
import { FakeAuthProvider, FakeControlApi, fixedClock, testModuleContext, type FixedClock, type TestModuleContext } from '@railhand/core-testkit';
import { WebBlockSchema, type WebBlock } from '../src/config.ts';
import { WebNotifier } from '../src/notifier.ts';
import { WebUiServer } from '../src/web-ui.ts';

export const SECRET = 'a-test-secret-with-more-than-32-characters';

/** One answer of the server. */
export interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
  json(): Record<string, unknown>;
}

/** Sends a request with exact headers (a test must be able to set `Host`). */
export function send(
  port: number,
  options: { method?: string; path: string; headers?: Record<string, string>; body?: string | Buffer },
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method: options.method ?? 'GET', path: options.path, headers: options.headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json: () => JSON.parse(text) as Record<string, unknown> });
      });
    });
    req.on('error', reject);
    req.end(options.body);
  });
}

/** Options of `startHarness`. */
export interface HarnessOptions {
  mode?: RunMode;
  auth?: AuthProvider;
  control?: FakeControlApi;
  web?: Partial<WebBlock>;
  secret?: string;
  requestTimeoutMs?: number;
}

/** A running server with a fake control API and helpers for a logged-in browser. */
export interface Harness {
  port: number;
  host: string;
  origin: string;
  control: FakeControlApi;
  ctx: TestModuleContext;
  clock: FixedClock;
  notifier: WebNotifier;
  ui: WebUiServer;
  /** The session cookie of the last `login()`. */
  cookie: string;
  csrf: string;
  /** A request with the own `Host`, the cookie and the CSRF token. */
  api(method: string, path: string, body?: unknown, extra?: Record<string, string>): Promise<Answer>;
  /** Opens `/` and `/api/status` like a browser with the login method none. */
  login(): Promise<void>;
}

function cookieOf(answer: Answer): string {
  const header = answer.headers['set-cookie'] ?? [];
  const first = header.find((line) => line.startsWith('aio_session=') || line.startsWith('__Host-aio_session='));
  return first === undefined ? '' : (first.split(';')[0] ?? '');
}

/** Starts a real server on a random port. It is stopped when the test ends. */
export async function startHarness(t: TestContext, options: HarnessOptions = {}): Promise<Harness> {
  const mode = options.mode ?? 'local';
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const ctx = await testModuleContext({ mode, clock, moduleId: 'web-ui' });
  const control = options.control ?? new FakeControlApi();
  const notifier = new WebNotifier(clock);
  const service = mode === 'service';
  const web = WebBlockSchema.parse({
    port: 0,
    ...(service ? { auth: 'ldap', publicUrl: 'https://orch.yourcompany.example', sessionSecretEnv: 'WEB_SECRET' } : {}),
    ...options.web,
  });
  const ui = new WebUiServer({
    web,
    mode,
    clock,
    logger: ctx.logger,
    notifier,
    isOrchError,
    ...(service || options.secret !== undefined ? { secret: options.secret ?? SECRET } : {}),
    ...(options.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: options.requestTimeoutMs }),
  });
  await ui.start(control, options.auth ?? new FakeAuthProvider());
  t.after(() => ui.stop());
  const realPort = ui.port ?? 0;
  const host = service ? 'orch.yourcompany.example' : `127.0.0.1:${String(realPort)}`;
  const origin = service ? 'https://orch.yourcompany.example' : `http://${host}`;
  const harness: Harness = {
    port: realPort,
    host,
    origin,
    control,
    ctx,
    clock,
    notifier,
    ui,
    cookie: '',
    csrf: '',
    api(method, path, body, extra) {
      const post = method === 'GET' ? {} : { Origin: origin, 'X-CSRF-Token': harness.csrf, 'Content-Type': 'application/json' };
      const headers: Record<string, string> = { Host: host, Cookie: harness.cookie, ...post, ...extra };
      return send(realPort, { method, path, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    },
    async login() {
      const page = await send(realPort, { path: '/', headers: { Host: host } });
      harness.cookie = cookieOf(page);
      const status = await harness.api('GET', '/api/status');
      harness.csrf = String(status.json().csrfToken);
    },
  };
  return harness;
}

export { cookieOf };
