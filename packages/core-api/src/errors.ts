import type { ErrorKind } from './domain.ts';
import { ERROR_KINDS } from './domain.ts';

/** Optional parts of an `OrchError`. */
export interface OrchErrorOptions {
  /** The system that failed, for example `github` or `claude-code`. Default `unknown`. */
  system?: string;
  /** Wait time before a retry, in milliseconds. */
  retryAfterMs?: number;
  httpStatus?: number;
  details?: Record<string, unknown>;
  cause?: unknown;
}

/** The one error type of the orchestrator. Its kind decides what the Team Lead does. */
export class OrchError extends Error {
  readonly kind: ErrorKind;
  readonly system: string;
  readonly retryAfterMs?: number;
  readonly httpStatus?: number;
  readonly details?: Record<string, unknown>;

  constructor(kind: ErrorKind, message: string, options: OrchErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'OrchError';
    this.kind = kind;
    this.system = options.system ?? 'unknown';
    if (options.retryAfterMs !== undefined) this.retryAfterMs = options.retryAfterMs;
    if (options.httpStatus !== undefined) this.httpStatus = options.httpStatus;
    if (options.details !== undefined) this.details = options.details;
  }
}

/**
 * True for an `OrchError`, also for one made by another copy of this package
 * (then `instanceof` fails, so the shape is checked too).
 */
export function isOrchError(value: unknown): value is OrchError {
  if (value instanceof OrchError) return true;
  if (!(value instanceof Error) || value.name !== 'OrchError') return false;
  const shape = value as Error & { kind?: unknown; system?: unknown };
  return ERROR_KINDS.some((kind) => kind === shape.kind) && typeof shape.system === 'string';
}

/** The message of an `Error`, or the text of any other thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The `code` string of a Node.js error, for example `ENOENT`. `undefined` for any other value. */
export function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const code = (error as Error & { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/** Options of `errorFromHttp`. */
export interface HttpErrorOptions {
  system?: string;
  message?: string;
  details?: Record<string, unknown>;
}

const TRANSIENT_STATUSES = new Set([408, 429]);
const PERMANENT_STATUSES = new Set([400, 401, 403, 404, 422]);

function kindOf(status: number): ErrorKind {
  if (TRANSIENT_STATUSES.has(status) || (status >= 500 && status <= 599)) return 'transient';
  if (PERMANENT_STATUSES.has(status)) return 'permanent';
  return 'unknown';
}

/** All three forms of an HTTP date start with the name of a weekday. */
const HTTP_DATE_START = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/;

/**
 * The wait time of a `Retry-After` value: a number of seconds or an HTTP date. Any other value gives `undefined`.
 * `Date.parse` alone reads texts such as `-1` as a date in the past, which means a retry without any wait.
 */
function retryAfterHeader(value: string, now: Date): number | undefined {
  const text = value.trim();
  if (/^\d+(\.\d+)?$/.test(text)) return Math.round(Number(text) * 1000);
  if (!HTTP_DATE_START.test(text)) return undefined;
  const date = Date.parse(text);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now.getTime());
}

function rateLimitReset(headers: Headers, now: Date): number | undefined {
  if (headers.get('x-ratelimit-remaining')?.trim() !== '0') return undefined;
  const reset = headers.get('x-ratelimit-reset')?.trim();
  if (reset === undefined || !/^\d+$/.test(reset)) return undefined;
  return Math.max(0, Number(reset) * 1000 - now.getTime());
}

/** The wait time from `Retry-After`, or from the rate limit headers. */
function waitFromHeaders(headers: Headers, now: Date): number | undefined {
  const retryAfter = headers.get('retry-after');
  const fromRetryAfter = retryAfter === null ? undefined : retryAfterHeader(retryAfter, now);
  return fromRetryAfter ?? rateLimitReset(headers, now);
}

/**
 * Makes an `OrchError` from an HTTP error answer (FR-105).
 * A 403 with a wait time from the headers is a rate limit, so its kind is `transient`.
 */
export function errorFromHttp(status: number, headers: Headers, now: Date, options: HttpErrorOptions = {}): OrchError {
  const retryAfterMs = waitFromHeaders(headers, now);
  const rateLimited = status === 403 && retryAfterMs !== undefined;
  return new OrchError(rateLimited ? 'transient' : kindOf(status), options.message ?? `HTTP ${String(status)}`, {
    system: options.system ?? 'http',
    httpStatus: status,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    ...(options.details === undefined ? {} : { details: options.details }),
  });
}
