import type { HttpInit, ModuleContext } from '@railhand/core-api';
import type { AtlassianAuth } from './auth/index.ts';

export type Product = 'jira' | 'confluence';

/** Options of one call. `query` values that are `undefined` are left out. */
export interface CallOptions {
  query?: Record<string, string | number | undefined>;
  /** A JSON body. */
  body?: unknown;
  /** A multipart body, for an upload. */
  form?: FormData;
  headers?: Record<string, string>;
  /** How often `ctx.http` may repeat a failed call. Use `0` for a POST that is not idempotent. */
  retries?: number;
  /** Stops the call and its retries when it is aborted (the settings section uses it). */
  signal?: AbortSignal;
}

/**
 * REST calls to Jira and Confluence of one site. All calls use `ctx.http`, which retries `transient` errors and
 * maps HTTP errors to an `OrchError`. The base URLs and the `Authorization` header come from the auth method.
 */
export class AtlassianClient {
  readonly ctx: ModuleContext;
  readonly auth: AtlassianAuth;

  constructor(ctx: ModuleContext, auth: AtlassianAuth) {
    this.ctx = ctx;
    this.auth = auth;
  }

  private async init(method: string, options: CallOptions): Promise<HttpInit> {
    const headers: Record<string, string> = {
      authorization: await this.auth.header(),
      accept: 'application/json',
      'user-agent': 'railhand',
      ...options.headers,
    };
    const extra = {
      ...(options.retries === undefined ? {} : { retries: options.retries }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    };
    if (options.form !== undefined) return { method, headers, body: options.form, ...extra };
    if (options.body === undefined) return { method, headers, ...extra };
    headers['content-type'] = 'application/json';
    return { method, headers, body: JSON.stringify(options.body), ...extra };
  }

  /** The full URL of a path of one product. */
  async url(product: Product, path: string, query?: CallOptions['query']): Promise<string> {
    const url = new URL(`${(await this.auth.sites())[product]}${path}`);
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }
    return url.toString();
  }

  /** One call. The answer is the `Response`. */
  async call(product: Product, method: string, path: string, options: CallOptions = {}): Promise<Response> {
    return this.ctx.http.request(await this.url(product, path, options.query), await this.init(method, options));
  }

  /** One call with a JSON answer. An empty answer (status 204) gives `undefined`. */
  async json<T>(product: Product, method: string, path: string, options: CallOptions = {}): Promise<T> {
    const text = await (await this.call(product, method, path, options)).text();
    return (text === '' ? undefined : JSON.parse(text)) as T;
  }

  /** Like `json`, but a 404 answer gives `undefined`. */
  async jsonOrUndefined<T>(product: Product, method: string, path: string, options: CallOptions = {}): Promise<T | undefined> {
    try {
      return await this.json<T>(product, method, path, options);
    } catch (error) {
      if (this.ctx.isOrchError(error) && error.httpStatus === 404) return undefined;
      throw error;
    }
  }

  /** The list `key` of an answer. A missing list is a `permanent` error and not a `TypeError`. */
  list<T>(answer: unknown, key: string): T[] {
    const value = (answer as Record<string, unknown> | null | undefined)?.[key];
    if (!Array.isArray(value)) throw this.ctx.error('permanent', `The answer of the server is not a list: the field "${key}" is missing.`);
    return value as T[];
  }

  /** Shortcut for a Jira REST call. `path` starts with `/rest/api/3`. */
  jira<T>(method: string, path: string, options: CallOptions = {}): Promise<T> {
    return this.json<T>('jira', method, path, options);
  }

  /** Downloads a file of Jira (an attachment) as bytes. */
  async download(path: string): Promise<Uint8Array> {
    const response = await this.call('jira', 'GET', path, { headers: { accept: '*/*' } });
    return new Uint8Array(await response.arrayBuffer());
  }
}
