const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** True for `localhost`, `127.0.0.1` and `[::1]`. */
export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/**
 * True for an `https` URL. A plain `http` URL is accepted only for a loopback host and only when `allowLoopback`
 * is true, so that a person can try the plugin with a local test server (never in service mode).
 */
export function isSecureUrl(text: string, allowLoopback: boolean): boolean {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  return allowLoopback && url.protocol === 'http:' && isLoopbackHost(url.hostname);
}
