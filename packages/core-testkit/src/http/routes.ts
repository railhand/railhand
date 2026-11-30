import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

/** What a route answers. */
export interface FakeHttpReply {
  /** Default 200. */
  status?: number;
  headers?: Record<string, string>;
  /** A JSON body. The content type is `application/json`. */
  json?: unknown;
  /** A text body. */
  body?: string;
  /** The path of a file whose content is the body, for example a recorded API answer. */
  fixture?: string;
  /** Waits this long before the answer. */
  delayMs?: number;
}

/** One request that the server got. */
export interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  /** Header names are lower case. */
  headers: Record<string, string>;
  body: string;
  /** The body parsed as JSON. It is `undefined` when the body is empty or not JSON. */
  json: unknown;
  /** Values of `:name` parts of the route path. */
  params: Record<string, string>;
}

/** One entry of the route table. */
export interface FakeHttpRoute extends FakeHttpReply {
  /** An HTTP method, or `ANY`. */
  method: string;
  /** An exact path, a pattern with `:name` parts and a final `*`, or a regular expression. */
  path: string | RegExp;
  /** Query values that must be present. */
  query?: Record<string, string>;
  /** Answers in order. The last one repeats. It replaces the reply fields of the route itself. */
  sequence?: FakeHttpReply[];
  /** Makes the answer from the request. It replaces the reply fields of the route itself. */
  reply?: (request: RecordedRequest) => FakeHttpReply;
}

/** Matches a path against a route pattern. Returns the parameters, or `undefined` for no match. */
export function matchPath(pattern: string | RegExp, path: string): Record<string, string> | undefined {
  if (pattern instanceof RegExp) return pattern.test(path) ? {} : undefined;
  const want = pattern.split('/');
  const have = path.split('/');
  const params: Record<string, string> = {};
  for (const [index, part] of want.entries()) {
    if (part === '*' && index === want.length - 1) return params;
    const value = have[index];
    if (value === undefined) return undefined;
    if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(value);
    else if (part !== value) return undefined;
  }
  return want.length === have.length ? params : undefined;
}

/** True when the route accepts the method and the query. */
export function matchesRequest(route: FakeHttpRoute, method: string, query: Record<string, string>): boolean {
  if (route.method !== 'ANY' && route.method !== method) return false;
  return Object.entries(route.query ?? {}).every(([name, value]) => query[name] === value);
}

/** Reads a fixture file and gives the content type of its extension. */
export async function readFixture(file: string): Promise<{ content: Buffer; contentType: string }> {
  const content = await readFile(file);
  return { content, contentType: extname(file) === '.json' ? 'application/json' : 'text/plain; charset=utf-8' };
}
