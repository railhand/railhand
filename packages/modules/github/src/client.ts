import type { HttpInit, ModuleContext, RepoRef } from '@railhand/core-api';
import type { TokenSource } from './auth.ts';
import type { Site } from './site.ts';

const MAX_PAGES = 100;
const NEXT_LINK = /<([^>]+)>\s*;\s*rel="next"/;
/** The answers that the client keeps for a conditional read. The oldest answer goes first, and a big answer is not kept. */
const MAX_CACHED_ANSWERS = 300;
const MAX_CACHED_CHARS = 500_000;

/** An answer to a GET with its ETag (AC-1209.3). */
interface CachedAnswer {
  etag: string;
  text: string;
  link: string | null;
}

interface GraphqlError {
  type?: string;
  message?: string;
}

interface GraphqlAnswer<T> {
  data?: T | null;
  errors?: GraphqlError[];
}

/** A failure of the GitHub server itself, for example a timeout of a query. GitHub gives it no `type`. */
function isServerFailure(error: GraphqlError): boolean {
  return error.type === undefined && error.message?.startsWith('Something went wrong') === true;
}

/**
 * The wait that a rate limit answer names, in milliseconds. It is `retry-after`, else the time until `x-ratelimit-reset`
 * when no request is left. GitHub sends both in seconds.
 */
function rateLimitWait(headers: Headers, now: Date): number | undefined {
  const retryAfter = headers.get('retry-after') ?? '';
  if (/^\d+$/.test(retryAfter)) return Number(retryAfter) * 1000;
  const reset = headers.get('x-ratelimit-reset') ?? '';
  if (headers.get('x-ratelimit-remaining') !== '0' || !/^\d+$/.test(reset)) return undefined;
  return Math.max(0, Number(reset) * 1000 - now.getTime());
}

/** Encodes the owner and name of a repository for a REST path. */
export function repoPath(repo: RepoRef): string {
  return `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;
}

/** The URL without query and fragment, for an error message. */
function withoutQuery(url: string): string {
  return url.split(/[?#]/)[0] ?? url;
}

/** REST and GraphQL calls to one GitHub site. All calls use `ctx.http`, which maps HTTP errors (AC-1209.2). */
export class GithubClient {
  readonly ctx: ModuleContext;
  readonly site: Site;
  readonly tokens: TokenSource;
  private readonly answers = new Map<string, CachedAnswer>();

  constructor(ctx: ModuleContext, site: Site, tokens: TokenSource) {
    this.ctx = ctx;
    this.site = site;
    this.tokens = tokens;
  }

  /** The HTTP status of an error that `ctx.http` made, or `undefined`. Safe for any thrown value. */
  statusOf(error: unknown): number | undefined {
    return this.ctx.isOrchError(error) ? error.httpStatus : undefined;
  }

  private async init(method: string, body?: unknown, token?: string, retries?: number): Promise<HttpInit> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${token ?? (await this.tokens.token())}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'railhand',
    };
    const options = retries === undefined ? {} : { retries };
    if (body === undefined) return { method, headers, ...options };
    headers['content-type'] = 'application/json';
    return { method, headers, body: JSON.stringify(body), ...options };
  }

  /**
   * One REST call with a JSON answer. `path` starts with `/` and is relative to the API base.
   * `retries: 0` sends a POST that is not idempotent only once. The engine then repeats the whole action.
   * A GET sends the ETag of its last answer. GitHub answers 304 for an unchanged resource, and that answer is not counted in the rate limit (AC-1209.3).
   */
  async rest<T>(method: string, path: string, body?: unknown, retries?: number): Promise<T> {
    const url = `${this.site.apiUrl}${path}`;
    if (method !== 'GET' || body !== undefined) return this.ctx.http.json<T>(url, await this.init(method, body, undefined, retries));
    return this.parseJson((await this.getAnswer(url, retries)).text, url) as T;
  }

  private parseJson(text: string, url: string): unknown {
    try {
      return JSON.parse(text);
    } catch (error) {
      throw this.ctx.error('permanent', `The answer of ${withoutQuery(url)} is not valid JSON`, { cause: error });
    }
  }

  /**
   * Reads the body of an answer. `ctx.http.request` has returned at this point, so it does not see a failure here.
   * A broken connection or a time limit at this point gives a `transient` error.
   */
  private async bodyOf(response: Response, url: string): Promise<string> {
    try {
      return await response.text();
    } catch (error) {
      throw this.ctx.error('transient', `The answer of ${withoutQuery(url)} was not received completely`, { cause: error });
    }
  }

  /** One GET with the ETag of the last answer of the same URL. A 304 gives the kept answer. */
  private async getAnswer(url: string, retries?: number): Promise<CachedAnswer> {
    const kept = this.answers.get(url);
    const init = await this.init('GET', undefined, undefined, retries);
    const asked = kept === undefined ? init : { ...init, headers: { ...(init.headers as Record<string, string>), 'if-none-match': kept.etag } };
    try {
      const response = await this.ctx.http.request(url, asked);
      const answer = { etag: response.headers.get('etag') ?? '', text: await this.bodyOf(response, url), link: response.headers.get('link') };
      this.keep(url, answer);
      return answer;
    } catch (error) {
      if (kept !== undefined && this.statusOf(error) === 304) return kept;
      throw error;
    }
  }

  private keep(url: string, answer: CachedAnswer): void {
    this.answers.delete(url);
    if (answer.etag === '' || answer.text.length > MAX_CACHED_CHARS) return;
    if (this.answers.size >= MAX_CACHED_ANSWERS) this.answers.delete(this.answers.keys().next().value ?? url);
    this.answers.set(url, answer);
  }

  /** The check call (AC-1202.4): `GET /user` with the token, or `GET /app` with the App JWT. */
  async checkIdentity(): Promise<{ login?: string; slug?: string }> {
    const path = this.tokens.checkPath;
    return this.ctx.http.json(`${this.site.apiUrl}${path}`, await this.init('GET', undefined, await this.tokens.checkToken()));
  }

  /** One REST call with a text answer, for example a job log. */
  async text(path: string): Promise<string> {
    const url = `${this.site.apiUrl}${path}`;
    return this.bodyOf(await this.ctx.http.request(url, await this.init('GET')), url);
  }

  /** Reads all pages of a list answer (an array). */
  paged<T>(path: string): Promise<T[]> {
    return this.walk<T>(path);
  }

  /** Reads all pages of an object answer that holds the list under `key`, for example `check_runs`. */
  pagedIn<T>(path: string, key: string): Promise<T[]> {
    return this.walk<T>(path, key);
  }

  /**
   * Follows the `Link: rel="next"` header, but only to the same origin as the API,
   * so the token never goes to another host.
   */
  private async walk<T>(path: string, key?: string): Promise<T[]> {
    const origin = new URL(this.site.apiUrl).origin;
    const items: T[] = [];
    let next: string | undefined = `${this.site.apiUrl}${path}`;
    for (let page = 0; next !== undefined && page < MAX_PAGES; page++) {
      const answer = await this.getAnswer(next);
      items.push(...this.listOf<T>(answer.text, key, next));
      const link = NEXT_LINK.exec(answer.link ?? '')?.[1];
      if (link !== undefined && new URL(link, next).origin !== origin) {
        throw this.ctx.error('permanent', 'The page link points to another host and was not followed.', { link });
      }
      next = link === undefined ? undefined : new URL(link, next).toString();
    }
    if (next !== undefined) this.ctx.logger.warn('Stopped reading pages at the page limit', { path, maxPages: MAX_PAGES });
    return items;
  }

  /** The list of one page. An answer that is not JSON or has no list is a `permanent` error. */
  private listOf<T>(text: string, key: string | undefined, url: string): T[] {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
    const items = key === undefined ? data : (data as Record<string, unknown> | null | undefined)?.[key];
    if (!Array.isArray(items)) throw this.ctx.error('permanent', 'GitHub gave an answer that is not a list.', { url });
    return items as T[];
  }

  /** The error of a 200 answer with an `errors` list. A rate limit also gets the wait time of the headers. */
  private graphqlError(errors: GraphqlError[], headers: Headers): Error {
    const message = `GitHub GraphQL error: ${errors.map((error) => error.message ?? 'GraphQL error').join('. ')}`;
    if (!errors.some((error) => error.type === 'RATE_LIMITED')) {
      return this.ctx.error(errors.some(isServerFailure) ? 'transient' : 'permanent', message);
    }
    const retryAfterMs = rateLimitWait(headers, this.ctx.clock.now());
    const limited = this.ctx.error('transient', message);
    return retryAfterMs === undefined ? limited : Object.assign(limited, { retryAfterMs });
  }

  /**
   * One GraphQL call. An `errors` list in a 200 answer becomes an `OrchError`.
   * It uses `ctx.http.request` and not `json`, because a rate limit names its wait time only in the headers.
   */
  async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const url = this.site.graphqlUrl;
    const response = await this.ctx.http.request(url, await this.init('POST', { query, variables }));
    const answer = this.parseJson(await this.bodyOf(response, url), url) as GraphqlAnswer<T>;
    if (answer.errors !== undefined && answer.errors.length > 0) throw this.graphqlError(answer.errors, response.headers);
    if (answer.data === undefined || answer.data === null) throw this.ctx.error('permanent', 'GitHub GraphQL answer has no data.');
    return answer.data;
  }
}
