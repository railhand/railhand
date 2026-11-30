import { SettingsDraftSchema, errorMessage, parseSettingsView } from '@railhand/core-api';
import type { Clock, SettingsError, SettingsView } from '@railhand/core-api';
import type { Masker } from '../log/mask.ts';
import type { RegisteredSection } from './registry.ts';

/** The time limit of one provider call, shorter than the 30 s of the web server (AC-214.3). */
export const PROVIDER_TIMEOUT_MS = 25_000;
/** The limit of the JSON of a view (AC-214.4). */
export const MAX_VIEW_BYTES = 256 * 1024;
/** The limit of the JSON of a draft (AC-214.5). */
export const MAX_DRAFT_BYTES = 64 * 1024;
const MAX_ERROR_CHARS = 300;
const MAX_ISSUES = 5;

/** What the call of a provider needs. */
export interface CallDeps {
  clock: Clock;
  masker: Masker;
  /** Aborted when the process stops. */
  stopSignal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
}

export type Called<T> = { ok: true; value: T } | { ok: false; error: SettingsError };

const TIMEOUT = Symbol('timeout');
const NEVER = new Promise<never>(() => undefined);

/** The error for a thrown value: the message is masked first and then cut to 300 characters (AC-214.3). */
export function failure(masker: Masker, error: unknown): SettingsError {
  return { code: 'provider-failed', message: masker.mask(errorMessage(error)).slice(0, MAX_ERROR_CHARS) };
}

function linkStop(deps: CallDeps, controller: AbortController): () => void {
  const stop = deps.stopSignal;
  if (stop === undefined) return () => undefined;
  const onStop = (): void => {
    controller.abort(stop.reason);
  };
  if (stop.aborted) onStop();
  stop.addEventListener('abort', onStop, { once: true });
  return () => {
    stop.removeEventListener('abort', onStop);
  };
}

/**
 * Runs the call of a provider with a time limit of the `Clock` and an `AbortSignal` (AC-214.3). The signal is aborted at the limit and
 * when the process stops. A thrown error gives `provider-failed`. Only this call fails.
 */
export async function callProvider<T>(deps: CallDeps, work: (signal: AbortSignal) => Promise<T>): Promise<Called<T>> {
  const controller = new AbortController();
  const unlink = linkStop(deps, controller);
  const timer = new AbortController();
  const limitMs = deps.timeoutMs ?? PROVIDER_TIMEOUT_MS;
  const limit = deps.clock.sleep(limitMs, timer.signal).then(
    () => TIMEOUT,
    () => NEVER,
  );
  let started: Promise<T>;
  try {
    started = work(controller.signal);
  } catch (error) {
    started = Promise.reject(error instanceof Error ? error : new Error(errorMessage(error)));
  }
  try {
    const winner = await Promise.race([started, limit]);
    if (winner === TIMEOUT) {
      controller.abort();
      started.catch(() => undefined);
      return { ok: false, error: { code: 'provider-timeout', message: `The section did not answer in ${String(limitMs / 1000)} seconds` } };
    }
    return { ok: true, value: winner as T };
  } catch (error) {
    return { ok: false, error: failure(deps.masker, error) };
  } finally {
    timer.abort();
    unlink();
  }
}

function jsonBytes(value: unknown): number | undefined {
  try {
    const text = JSON.stringify(value) as string | undefined;
    return text === undefined ? undefined : Buffer.byteLength(text);
  } catch {
    return undefined;
  }
}

function invalidView(message: string): { ok: false; error: SettingsError } {
  return { ok: false, error: { code: 'invalid-view', message } };
}

/**
 * Checks a view of a provider (AC-214.4): at most 256 KB of JSON, the strict schema of format 1 with the declared action IDs, and the
 * ID of the called section. A wrong view gives `invalid-view` with at most 5 issues in the message.
 */
export function checkView(value: unknown, section: RegisteredSection): Called<SettingsView> {
  const id = section.provider.id;
  const bytes = jsonBytes(value);
  if (bytes === undefined) return invalidView(`The view of ${id} cannot be written as JSON`);
  if (bytes > MAX_VIEW_BYTES) return invalidView(`The view of ${id} has ${String(bytes)} bytes, and the limit is ${String(MAX_VIEW_BYTES)}`);
  const parsed = parseSettingsView(value, section.provider.actions.map((action) => action.id));
  if (!parsed.ok) {
    const shown = parsed.issues.slice(0, MAX_ISSUES).map((issue) => `${issue.path}: ${issue.message}`);
    const more = parsed.issues.length > MAX_ISSUES ? ` (and ${String(parsed.issues.length - MAX_ISSUES)} more)` : '';
    return invalidView(`The view of ${id} is not valid: ${shown.join('; ')}${more}`);
  }
  if (parsed.view.sectionId !== id) return invalidView(`The view says that it is for "${parsed.view.sectionId}", but the section is "${id}"`);
  return { ok: true, value: parsed.view };
}

/** Checks a draft (AC-214.5): the schema of core-api and at most 64 KB of JSON. Returns the error, or `undefined` when it is good. */
export function draftError(draft: unknown): SettingsError | undefined {
  if (!SettingsDraftSchema.safeParse(draft).success) return { code: 'invalid-draft', message: 'The draft has a value of a type that is not allowed' };
  const bytes = jsonBytes(draft);
  if (bytes === undefined || bytes > MAX_DRAFT_BYTES) return { code: 'invalid-draft', message: `The draft is over ${String(MAX_DRAFT_BYTES)} bytes` };
  return undefined;
}
