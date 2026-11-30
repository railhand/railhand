/** The only host that tests may call (test-strategy section 2). */
export const ALLOWED_TEST_HOST = '127.0.0.1';

function hostOf(input: Parameters<typeof fetch>[0]): string {
  const text = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return new URL(text).hostname;
}

/**
 * Wraps the global `fetch` so that a call to any host other than `127.0.0.1` throws.
 * Returns a function that puts the old `fetch` back. Call it in `after()`.
 */
export function blockExternalFetch(): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const host = hostOf(input);
    if (host !== ALLOWED_TEST_HOST) {
      return Promise.reject(new Error(`Network access to "${host}" is blocked in tests. Use startFakeHttp on ${ALLOWED_TEST_HOST}.`));
    }
    return original(input, init);
  };
  return () => {
    globalThis.fetch = original;
  };
}
