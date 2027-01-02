import { OrchError, errorFromHttp, errorMessage } from '@railhand/core-api';
import type { Clock, HttpInit, ModuleHttp } from '@railhand/core-api';
import type { Masker } from '../log/mask.ts';

/** Default timeout of one HTTP call (AC-812.2). */
export const HTTP_TIMEOUT_MS = 30_000;
/** Retries of a `transient` error (AC-812.2). */
export const HTTP_MAX_RETRIES = 3;
/** The longest wait that `Retry-After` can cause inside one call. A longer wait is left to the Team Lead. */
export const HTTP_MAX_WAIT_MS = 60_000;
/** How much of the text of a 403 answer the error keeps. */
const ERROR_TEXT_CHARS = 500;

/** What `createHttp` needs. */
export interface HttpDeps {
  moduleId: string;
  clock: Clock;
  masker: Masker;
}

/** The URL without query and fragment, so a token in the query never reaches an error message. */
function safeUrl(url: string, masker: Masker): string {
  return masker.mask(url.split(/[?#]/)[0] ?? url);
}

function waitTime(error: OrchError, attempt: number): number {
  return error.retryAfterMs ?? 1000 * 2 ** attempt;
}

/** A wait that is longer than the limit is not served in the call, so a rate limit does not hold the tick. The Team Lead waits (AC-702.1). */
function isLongWait(error: OrchError): boolean {
  return error.retryAfterMs !== undefined && error.retryAfterMs > HTTP_MAX_WAIT_MS;
}

function networkError(error: unknown, url: string, deps: HttpDeps): OrchError {
  const reason = errorMessage(error);
  const cause = (error as { cause?: { message?: string } }).cause?.message;
  const text = deps.masker.mask(cause === undefined ? reason : `${reason} (${cause})`);
  return new OrchError('transient', `HTTP call to ${safeUrl(url, deps.masker)} failed: ${text}`, { system: deps.moduleId, cause: error });
}

async function attemptOnce(url: string, init: HttpInit, deps: HttpDeps): Promise<Response | OrchError> {
  const { timeoutMs, ...rest } = init;
  const timeout = AbortSignal.timeout(timeoutMs ?? HTTP_TIMEOUT_MS);
  const signal = rest.signal ? AbortSignal.any([rest.signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch(url, { ...rest, signal });
    // The whole body is read here, so a lost connection or a timeout in the body is retried too. The copy is read,
    // so the caller gets the answer with its URL and headers, and reads the body from memory.
    if (response.ok) await response.clone().arrayBuffer();
  } catch (error) {
    if (rest.signal?.aborted === true) throw error;
    return networkError(error, url, deps);
  }
  if (response.ok) return response;
  // A 403 can mean missing rights or a rate limit that only the text names, so the module gets the start of the text.
  // The text is masked before it is cut, so no part of a secret stays at the end.
  const details = response.status === 403 ? { responseText: deps.masker.mask(await response.text().catch(() => '')).slice(0, ERROR_TEXT_CHARS) } : undefined;
  await response.body?.cancel().catch(() => undefined);
  return errorFromHttp(response.status, response.headers, deps.clock.now(), {
    system: deps.moduleId,
    message: `HTTP ${String(response.status)} from ${safeUrl(url, deps.masker)}`,
    ...(details === undefined ? {} : { details }),
  });
}

/**
 * The `ctx.http` of a module (AC-812.2): `fetch` with a timeout of 30 s. An error answer becomes an `OrchError` through
 * `errorFromHttp`. A `transient` error (also a network error or a timeout) is retried at most 3 times,
 * or `init.retries` times when it is set (`0` means no retry). The body of an answer is read inside the call, so a
 * connection that breaks in the body is a network error too.
 * The wait is `retryAfterMs` or 1 s, 2 s, 4 s. A `retryAfterMs` of more than 60 s is not waited for: the `OrchError` is thrown at once
 * with the full `retryAfterMs`. After the last retry the `OrchError` is thrown.
 * A call that the caller aborted is not retried.
 */
export function createHttp(deps: HttpDeps): ModuleHttp {
  const request = async (url: string, init: HttpInit = {}): Promise<Response> => {
    for (let attempt = 0; ; attempt += 1) {
      const outcome = await attemptOnce(url, init, deps);
      if (!(outcome instanceof OrchError)) return outcome;
      if (outcome.kind !== 'transient' || attempt >= (init.retries ?? HTTP_MAX_RETRIES) || isLongWait(outcome)) throw outcome;
      await deps.clock.sleep(waitTime(outcome, attempt), init.signal ?? undefined);
    }
  };
  return {
    request,
    text: async (url, init) => (await request(url, init)).text(),
    json: async <T>(url: string, init?: HttpInit): Promise<T> => {
      const response = await request(url, init);
      try {
        return (await response.json()) as T;
      } catch (error) {
        throw new OrchError('permanent', `The answer of ${safeUrl(url, deps.masker)} is not valid JSON`, { system: deps.moduleId, cause: error });
      }
    },
  };
}
