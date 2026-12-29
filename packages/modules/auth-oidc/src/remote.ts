import type { ModuleContext } from '@railhand/core-api';
import type { z } from 'zod';

/** The parts of a request that the module sets. */
export interface JsonRequest {
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
}

/** The reason of a failed request for the log. It is masked before it is cut (AC-804.5). */
function reasonOf(ctx: ModuleContext, error: unknown): string {
  return error instanceof Error ? (ctx.mask?.(error.message) ?? error.message).slice(0, 200) : 'unknown';
}

/**
 * Sends one request through `ctx.http`, never follows a redirect, and checks the JSON answer with a schema.
 * The error that comes out has a short fixed message. The text of the answer is never put in it.
 */
export async function requestJson<T>(ctx: ModuleContext, what: string, url: string, schema: z.ZodType<T>, init: JsonRequest = {}): Promise<T> {
  let answer: unknown;
  try {
    answer = await ctx.http.json(url, { redirect: 'error', ...(init.method === undefined ? {} : { method: init.method }), ...(init.body === undefined ? {} : { body: init.body }), headers: { accept: 'application/json', ...init.headers } });
  } catch (error) {
    const known = ctx.isOrchError(error) ? error : undefined;
    const kind = known?.kind ?? 'transient';
    const status = known?.httpStatus;
    ctx.logger.warn(`oidc: ${what} failed`, { reason: reasonOf(ctx, error), ...(status === undefined ? {} : { status }) });
    throw ctx.error(kind, status === undefined ? `The identity provider did not answer the ${what}` : `The identity provider refused the ${what} (HTTP ${String(status)})`, status === undefined ? undefined : { status });
  }
  const checked = schema.safeParse(answer);
  if (!checked.success) throw ctx.error('permanent', `The identity provider gave an unexpected answer to the ${what}`);
  return checked.data;
}
